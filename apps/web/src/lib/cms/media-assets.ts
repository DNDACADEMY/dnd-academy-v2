import 'server-only';
import { and, desc, eq, ilike, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type { MediaItem, MediaLibrary, mediaRequest } from './content-contract';
import { cmsDb, withDbError } from './db';
import { DatabaseError } from './db';
import { isS3Media, s3PublicMedia, s3SignedRead } from './s3-media';
import { mediaAssetsTable } from './schema';
import { storageClient, supabaseUrl } from './supabase';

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

const assetSelection = {
  id: mediaAssetsTable.id,
  object_key: mediaAssetsTable.objectKey,
  bucket: mediaAssetsTable.bucket,
  bytes: mediaAssetsTable.bytes,
  sha256: mediaAssetsTable.sha256,
  mime: mediaAssetsTable.mime,
  ready: mediaAssetsTable.ready,
  display_name: mediaAssetsTable.displayName,
  publication_pending: mediaAssetsTable.publicationPending,
};

export async function mediaAssets(ids: string[]) {
  if (!ids.length) return new Map<string, Asset>();
  const rows = await withDbError(() =>
    cmsDb()
      .select(assetSelection)
      .from(mediaAssetsTable)
      .where(inArray(mediaAssetsTable.id, [...new Set(ids)])),
  );
  return new Map((rows as Asset[]).map((asset) => [asset.id, asset]));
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
    const { data, error } = await storageClient().storage.from(draftBucket).createSignedUrls(draftKeys, 300);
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
  const { data, error } = await storageClient().storage.from(bucket).createSignedUrl(key, 300);
  if (error) throw new DatabaseError('MEDIA_INVALID');
  return data.signedUrl;
}

export async function recordAsset(asset: Omit<Asset, 'id' | 'ready'>) {
  const db = cmsDb();
  await withDbError(() =>
    db
      .insert(mediaAssetsTable)
      .values({
        bucket: asset.bucket,
        objectKey: asset.object_key,
        mime: asset.mime,
        bytes: asset.bytes,
        sha256: asset.sha256,
        displayName: asset.display_name,
        ...(asset.publication_pending !== undefined ? { publicationPending: asset.publication_pending } : {}),
      })
      .onConflictDoNothing({ target: [mediaAssetsTable.bucket, mediaAssetsTable.objectKey] }),
  );
  const rows = await withDbError(() =>
    db
      .select({
        id: mediaAssetsTable.id,
        sha256: mediaAssetsTable.sha256,
        bytes: mediaAssetsTable.bytes,
        mime: mediaAssetsTable.mime,
        ready: mediaAssetsTable.ready,
      })
      .from(mediaAssetsTable)
      .where(and(eq(mediaAssetsTable.bucket, asset.bucket), eq(mediaAssetsTable.objectKey, asset.object_key)))
      .limit(1),
  );
  const recorded = rows.at(0);
  if (
    !recorded ||
    !recorded.ready ||
    recorded.sha256 !== asset.sha256 ||
    recorded.bytes !== asset.bytes ||
    recorded.mime !== asset.mime
  )
    throw new DatabaseError('MEDIA_INVALID');
  return recorded.id;
}

export async function readMediaLibrary(request: Extract<z.infer<typeof mediaRequest>, { action: 'library' }>) {
  const pageSize = 18;
  const start = request.page * pageSize;
  const filters = [
    eq(mediaAssetsTable.ready, true),
    eq(mediaAssetsTable.publicationPending, false),
    eq(mediaAssetsTable.mime, request.mime),
  ];
  if (request.query) {
    const pattern = request.query.replace(/[\\%_]/g, '\\$&');
    filters.push(ilike(mediaAssetsTable.displayName, `%${pattern}%`));
  }
  const rows = await withDbError(() =>
    cmsDb()
      .select(assetSelection)
      .from(mediaAssetsTable)
      .where(and(...filters))
      .orderBy(desc(mediaAssetsTable.createdAt), desc(mediaAssetsTable.id))
      .offset(start)
      .limit(pageSize + 1),
  );
  return {
    items: await mediaItems((rows as Asset[]).slice(0, pageSize)),
    hasMore: rows.length > pageSize,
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
