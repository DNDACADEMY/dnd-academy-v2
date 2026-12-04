import 'server-only';
import type { z } from 'zod';

import type { MediaItem, MediaLibrary, mediaRequest } from './content-contract';
import { isS3Media, s3PublicMedia, s3SignedRead } from './s3-media';
import { database, DatabaseError, supabaseUrl } from './supabase';

export const draftBucket = 'cms-drafts';
export const publicBucket = 'cms-public';
type Asset = {
  id: string;
  object_key: string;
  bucket: string;
  bytes: number;
  sha256: string;
  mime: MediaItem['mime'];
  display_name: string | null;
  ready: boolean;
  publication_pending?: boolean;
};

export function publicMedia(key: string) {
  if (isS3Media(key)) return s3PublicMedia(key);
  return new URL(
    `/storage/v1/object/public/${publicBucket}/${key.split('/').map(encodeURIComponent).join('/')}`,
    supabaseUrl(),
  ).href;
}

const assetColumns = 'id,object_key,bucket,bytes,sha256,mime,ready,display_name,publication_pending';

export async function mediaAssets(ids: string[]) {
  if (!ids.length) return new Map<string, Asset>();
  const result = await database()
    .from('media_assets')
    .select(assetColumns)
    .in('id', [...new Set(ids)]);
  if (result.error) throw new DatabaseError(result.error.code);
  return new Map((result.data as Asset[]).map((asset) => [asset.id, asset]));
}

export async function requireAttachableMedia(images: string[], pdf?: string | null) {
  const assets = await mediaAssets(pdf ? [...images, pdf] : images);
  function matches(id: string, mime: MediaItem['mime']) {
    const asset = assets.get(id);
    return asset?.ready && !asset.publication_pending && asset.mime === mime;
  }
  if (images.some((id) => !matches(id, 'image/webp')) || (pdf && !matches(pdf, 'application/pdf'))) {
    throw new DatabaseError('MEDIA_INVALID');
  }
}

export async function previewMedia(ids: string[]) {
  return mediaItems([...(await mediaAssets(ids)).values()].filter((asset) => asset.ready));
}

async function mediaItems(records: Asset[]): Promise<MediaItem[]> {
  const drafts = records.filter((asset) => asset.bucket === draftBucket);
  const draftKeys = drafts.map((asset) => asset.object_key).filter((key) => !isS3Media(key));
  const signed = new Map(
    await Promise.all(
      drafts
        .map((asset) => asset.object_key)
        .filter(isS3Media)
        .map(async (key) => [key, await s3SignedRead(key)] as const),
    ),
  );
  if (draftKeys.length) {
    const { data, error } = await database().storage.from(draftBucket).createSignedUrls(draftKeys, 300);
    if (error) throw new DatabaseError('MEDIA_INVALID');
    for (const item of data) {
      if (item.path && item.signedUrl && !item.error) signed.set(item.path, item.signedUrl);
    }
  }
  return records.flatMap((asset) => {
    const url = asset.bucket === publicBucket ? publicMedia(asset.object_key) : signed.get(asset.object_key);
    return url ? [{ id: asset.id, mime: asset.mime, name: asset.display_name, bytes: asset.bytes, url }] : [];
  });
}

export async function signedRead(bucket: string, key: string) {
  if (isS3Media(key)) return s3SignedRead(key);
  const { data, error } = await database().storage.from(bucket).createSignedUrl(key, 300);
  if (error) throw new DatabaseError('MEDIA_INVALID');
  return data.signedUrl;
}

export async function recordAsset(asset: Omit<Asset, 'id' | 'ready'>) {
  const db = database();
  const { error } = await db
    .from('media_assets')
    .upsert(asset, { onConflict: 'bucket,object_key', ignoreDuplicates: true });
  if (error) throw new DatabaseError(error.code);
  const result = await db
    .from('media_assets')
    .select('id,sha256,bytes,mime,ready')
    .eq('bucket', asset.bucket)
    .eq('object_key', asset.object_key)
    .single();
  if (
    result.error ||
    !result.data.ready ||
    result.data.sha256 !== asset.sha256 ||
    result.data.bytes !== asset.bytes ||
    result.data.mime !== asset.mime
  )
    throw new DatabaseError('MEDIA_INVALID');
  return result.data.id as string;
}

export async function readMediaLibrary(request: Extract<z.infer<typeof mediaRequest>, { action: 'library' }>) {
  const db = database();
  const pageSize = 18;
  const start = request.page * pageSize;
  let query = db
    .from('media_assets')
    .select(assetColumns)
    .eq('ready', true)
    .eq('publication_pending', false)
    .eq('mime', request.mime);
  if (request.query) {
    const pattern = request.query.replace(/[\\%_]/g, '\\$&');
    query = query.ilike('display_name', `%${pattern}%`);
  }
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, start + pageSize);
  if (error) throw new DatabaseError(error.code);
  return {
    items: await mediaItems((data as Asset[]).slice(0, pageSize)),
    hasMore: data.length > pageSize,
  } satisfies MediaLibrary;
}

export async function readMediaPreview(id: string) {
  const asset = (await mediaAssets([id])).get(id);
  if (!asset?.ready) throw new DatabaseError('MEDIA_INVALID');
  return {
    url:
      asset.bucket === publicBucket ? publicMedia(asset.object_key) : await signedRead(asset.bucket, asset.object_key),
    mime: asset.mime,
  };
}
