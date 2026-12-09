import 'server-only';
import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { type MediaItem, type mediaRequest, mediaMax } from './content-contract';
import { cmsDb, withDbError } from './db';
import { DatabaseError } from './db';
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
import { cmsUploads } from './schema';
import { storageClient, supabaseUrl } from './supabase';

export async function handleMedia(
  owner: { actor: string } | { submissionLinkId: string },
  request: z.infer<typeof mediaRequest>,
) {
  if (request.action === 'library') return readMediaLibrary(request);
  if (request.action === 'preview') return readMediaPreview(request.id);

  const db = cmsDb();
  const isSubmission = 'submissionLinkId' in owner;
  const ownerFilter = isSubmission
    ? eq(cmsUploads.submissionLinkId, owner.submissionLinkId)
    : eq(cmsUploads.actor, owner.actor);

  if (request.action === 'upload') {
    const configuredMax = Number(process.env.DND_CMS_UPLOAD_LIMIT_BYTES) || mediaMax;
    if (request.bytes > Math.min(configuredMax, mediaMax)) throw new DatabaseError('MEDIA_LIMIT');
    const key = randomUUID();
    const useS3 = process.env.DND_CMS_UPLOAD_PROVIDER === 's3';
    const objectKey = useS3 ? s3DraftKey(key, request.mime) : key;
    const multipartId =
      useS3 && request.bytes > s3MultipartThreshold ? await startS3Multipart(objectKey, request.mime) : null;
    await withDbError(() =>
      db.insert(cmsUploads).values({
        objectKey: key,
        ...(isSubmission ? { submissionLinkId: owner.submissionLinkId } : { actor: owner.actor }),
        mime: request.mime,
        bytes: request.bytes,
        ...(useS3 ? { storageProvider: 's3', multipartId } : {}),
      }),
    );
    if (useS3) {
      return multipartId
        ? { provider: 's3', key, method: 'multipart' }
        : { provider: 's3', key, method: 'put', ...(await s3UploadUrl(objectKey, request.mime, request.bytes)) };
    }

    const { data: upload, error: uploadError } = await storageClient()
      .storage.from(draftBucket)
      .createSignedUploadUrl(key);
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

  const rows = await withDbError(() =>
    db
      .select({
        storageProvider: cmsUploads.storageProvider,
        mime: cmsUploads.mime,
        bytes: cmsUploads.bytes,
        multipartId: cmsUploads.multipartId,
        verifiedAssetId: cmsUploads.verifiedAssetId,
      })
      .from(cmsUploads)
      .where(and(ownerFilter, eq(cmsUploads.objectKey, request.key)))
      .limit(1),
  );
  const reservation = rows.at(0);
  if (!reservation) throw new DatabaseError('MEDIA_INVALID');
  const mime = reservation.mime as MediaItem['mime'];
  const useS3 = reservation.storageProvider === 's3';
  const objectKey = useS3 ? s3DraftKey(request.key, mime) : request.key;

  if (request.action === 'resume') {
    if (!useS3) throw new DatabaseError('MEDIA_INVALID');
    return reservation.multipartId
      ? { method: 'multipart', ...(await s3MultipartUrls(objectKey, reservation.multipartId, reservation.bytes)) }
      : { method: 'put', ...(await s3UploadUrl(objectKey, mime, reservation.bytes)) };
  }

  if (reservation.verifiedAssetId) return { id: reservation.verifiedAssetId };
  if (reservation.multipartId) await finishS3Multipart(objectKey, reservation.multipartId, reservation.bytes);
  const sha256 = await digestMedia(await signedRead(draftBucket, objectKey), mime, reservation.bytes, true);
  const id = await recordAsset({
    bucket: draftBucket,
    object_key: objectKey,
    mime,
    bytes: reservation.bytes,
    sha256,
    display_name: request.name ?? null,
  });
  if (isSubmission) {
    await withDbError(() =>
      db
        .update(cmsUploads)
        .set({ verifiedAssetId: id })
        .where(and(ownerFilter, eq(cmsUploads.objectKey, request.key))),
    );
  }
  return { id };
}

function s3DraftKey(key: string, mime: MediaItem['mime']) {
  return `s3/cms/drafts/${key}.${mediaExtension(mime)}`;
}
