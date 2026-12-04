import 'server-only';
import { randomUUID } from 'node:crypto';

import { draftBucket, mediaAssets, publicBucket, recordAsset, signedRead } from './media-assets';
import { digestMedia } from './media-digest';
import { publishWithCopies } from './media-publication-flow';
import { deleteS3Media, isS3Media, mediaExtension, publishS3Media } from './s3-media';
import { database, DatabaseError, rpc } from './supabase';

const copiesTable = 'cms_media_publication_copies';

async function removeCopyRecord(key: string) {
  const { error } = await database().from(copiesTable).delete().eq('object_key', key);
  if (error) throw new DatabaseError(error.code);
}

async function keepCopy(key: string) {
  const { error } = await database()
    .from('media_assets')
    .update({ publication_pending: false })
    .eq('bucket', publicBucket)
    .eq('object_key', key);
  if (error) throw new DatabaseError(error.code);
  await removeCopyRecord(key);
}

async function discardCopy(key: string) {
  if (!(await rpc<boolean>('prepare_media_copy_cleanup', { copy_key: key }))) return;
  if (isS3Media(key)) {
    await deleteS3Media(key);
  } else {
    const { error } = await database().storage.from(publicBucket).remove([key]);
    if (error) throw new DatabaseError('MEDIA_INVALID');
  }
  await removeCopyRecord(key);
}

async function finishCopies(keys: string[], committed: boolean) {
  // Keep failed cleanup records for the next publication. Do not mask the publish outcome.
  const results = await Promise.allSettled(keys.map((key) => (committed ? keepCopy(key) : discardCopy(key))));
  if (results.some((result) => result.status === 'rejected')) {
    console.warn('CMS publication media cleanup deferred');
  }
}

async function cleanExpiredCopies() {
  const { data, error } = await database()
    .from(copiesTable)
    .select('object_key')
    .lt('cleanup_after', new Date().toISOString())
    .order('cleanup_after')
    .limit(8);
  if (!error)
    await finishCopies(
      data.map(({ object_key }) => object_key as string),
      false,
    );
}

export async function publishWithMedia<Result>(
  ids: string[],
  commit: (replacements: Record<string, string>) => Promise<Result>,
) {
  await cleanExpiredCopies();
  return publishWithCopies((onCopy) => copyPublicationAssets(ids, onCopy), commit, finishCopies);
}

async function copyPublicationAssets(ids: string[], onCopy: (key: string) => void) {
  const assets = await mediaAssets(ids);
  const replacements: Record<string, string> = {};
  const attempt = randomUUID();
  for (const id of new Set(ids)) {
    const asset = assets.get(id);
    if (!asset?.ready) throw new DatabaseError('MEDIA_INVALID');
    if (asset.bucket === publicBucket) continue;
    const useS3 = isS3Media(asset.object_key);
    const attemptKey = `published/attempt-${attempt}/${asset.id}`;
    const key = useS3 ? `s3/cms/${attemptKey}.${mediaExtension(asset.mime)}` : attemptKey;
    const { error: reservation } = await database().from(copiesTable).insert({ object_key: key });
    if (reservation) throw new DatabaseError(reservation.code);
    onCopy(key);
    if (useS3) {
      await publishS3Media(asset.object_key, key, asset.mime);
    } else {
      const { error } = await database()
        .storage.from(draftBucket)
        .copy(asset.object_key, key, { destinationBucket: publicBucket });
      if (error) throw new DatabaseError('MEDIA_INVALID');
    }
    // Verify through a signed URL so a failed attempt cannot warm the public CDN URL.
    const actual = await digestMedia(await signedRead(publicBucket, key), asset.mime, asset.bytes);
    if (actual !== asset.sha256) throw new DatabaseError('MEDIA_INVALID');
    replacements[id] = await recordAsset({
      bucket: publicBucket,
      object_key: key,
      mime: asset.mime,
      bytes: asset.bytes,
      sha256: actual,
      publication_pending: true,
      display_name: asset.display_name,
    });
  }
  return replacements;
}
