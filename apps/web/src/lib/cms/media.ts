import 'server-only';
import { randomUUID } from 'node:crypto';

import type { z } from 'zod';

import { type MediaItem, type mediaRequest, mediaMax } from './content-contract';
import { draftBucket, readMediaLibrary, readMediaPreview, recordAsset, signedRead } from './media-assets';
import { digestMedia } from './media-digest';
import {
  finishS3Multipart,
  mediaExtension,
  s3MultipartThreshold,
  s3MultipartUrls,
  s3UploadUrl,
  startS3Multipart,
} from './s3-media';
import { database, DatabaseError, supabaseUrl } from './supabase';

export async function handleMedia(
  owner: { actor: string } | { submissionLinkId: string },
  request: z.infer<typeof mediaRequest>,
) {
  if (request.action === 'library') return readMediaLibrary(request);
  if (request.action === 'preview') return readMediaPreview(request.id);

  const db = database();
  const [ownerColumn, ownerId] =
    'actor' in owner ? (['actor', owner.actor] as const) : (['submission_link_id', owner.submissionLinkId] as const);

  if (request.action === 'upload') {
    const configuredMax = Number(process.env.DND_CMS_UPLOAD_LIMIT_BYTES) || mediaMax;
    if (request.bytes > Math.min(configuredMax, mediaMax)) throw new DatabaseError('MEDIA_LIMIT');
    const key = randomUUID();
    const useS3 = process.env.DND_CMS_UPLOAD_PROVIDER === 's3';
    const objectKey = useS3 ? s3DraftKey(key, request.mime) : key;
    const multipartId =
      useS3 && request.bytes > s3MultipartThreshold ? await startS3Multipart(objectKey, request.mime) : null;
    const { error } = await db.from('cms_uploads').insert({
      object_key: key,
      [ownerColumn]: ownerId,
      mime: request.mime,
      bytes: request.bytes,
      ...(useS3 ? { storage_provider: 's3', multipart_id: multipartId } : {}),
    });
    if (error) throw new DatabaseError(error.code);
    if (useS3) {
      return multipartId
        ? { provider: 's3', key, method: 'multipart' }
        : { provider: 's3', key, method: 'put', ...(await s3UploadUrl(objectKey, request.mime, request.bytes)) };
    }

    const { data: upload, error: uploadError } = await db.storage.from(draftBucket).createSignedUploadUrl(key);
    if (uploadError) throw new DatabaseError('MEDIA_INVALID');
    const endpoint = new URL('/storage/v1/upload/resumable/sign', supabaseUrl());
    if (endpoint.hostname.endsWith('.supabase.co'))
      endpoint.hostname = endpoint.hostname.replace('.supabase.co', '.storage.supabase.co');
    return {
      provider: 'supabase',
      key,
      url: upload.signedUrl,
      token: upload.token,
      endpoint: endpoint.href,
      bucket: draftBucket,
    };
  }

  const { data: reservation, error } = await db
    .from('cms_uploads')
    .select('storage_provider,mime,bytes,multipart_id,verified_asset_id')
    .eq(ownerColumn, ownerId)
    .eq('object_key', request.key)
    .single();
  if (error) throw new DatabaseError('MEDIA_INVALID');
  const useS3 = reservation.storage_provider === 's3';
  const objectKey = useS3 ? s3DraftKey(request.key, reservation.mime) : request.key;

  if (request.action === 'resume') {
    if (!useS3) throw new DatabaseError('MEDIA_INVALID');
    return reservation.multipart_id
      ? { method: 'multipart', ...(await s3MultipartUrls(objectKey, reservation.multipart_id, reservation.bytes)) }
      : { method: 'put', ...(await s3UploadUrl(objectKey, reservation.mime, reservation.bytes)) };
  }

  if (reservation.verified_asset_id) return { id: reservation.verified_asset_id };
  if (reservation.multipart_id) await finishS3Multipart(objectKey, reservation.multipart_id, reservation.bytes);
  const sha256 = await digestMedia(await signedRead(draftBucket, objectKey), reservation.mime, reservation.bytes, true);
  const id = await recordAsset({
    bucket: draftBucket,
    object_key: objectKey,
    mime: reservation.mime,
    bytes: reservation.bytes,
    sha256,
    display_name: request.name ?? null,
  });
  if (ownerColumn === 'submission_link_id') {
    const { error: attachError } = await db
      .from('cms_uploads')
      .update({ verified_asset_id: id })
      .eq(ownerColumn, ownerId)
      .eq('object_key', request.key);
    if (attachError) throw new DatabaseError(attachError.code);
  }
  return { id };
}

function s3DraftKey(key: string, mime: MediaItem['mime']) {
  return `s3/cms/drafts/${key}.${mediaExtension(mime)}`;
}
