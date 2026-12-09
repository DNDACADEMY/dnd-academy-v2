import 'server-only';
import { randomUUID } from 'node:crypto';

import { and, asc, eq, lt, sql } from 'drizzle-orm';

import { cmsDb, pgErrorCode, withDbError } from './db';
import { DatabaseError } from './db';
import { draftBucket, mediaAssets, publicBucket, recordAsset, signedRead } from './media-assets';
import { digestMedia } from './media-digest';
import { publishWithCopies } from './media-publication-flow';
import { deleteS3Media, isS3Media, mediaExtension, publishS3Media } from './s3-media';
import { cmsMediaPublicationCopies, mediaAssetsTable } from './schema';
import { storageClient } from './supabase';

async function removeCopyRecord(key: string) {
  await withDbError(() =>
    cmsDb().delete(cmsMediaPublicationCopies).where(eq(cmsMediaPublicationCopies.objectKey, key)),
  );
}

async function keepCopy(key: string) {
  await withDbError(() =>
    cmsDb()
      .update(mediaAssetsTable)
      .set({ publicationPending: false })
      .where(and(eq(mediaAssetsTable.bucket, publicBucket), eq(mediaAssetsTable.objectKey, key))),
  );
  await removeCopyRecord(key);
}

async function prepareMediaCopyCleanup(copyKey: string): Promise<boolean> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const existing = await tx
        .select({ objectKey: cmsMediaPublicationCopies.objectKey })
        .from(cmsMediaPublicationCopies)
        .where(eq(cmsMediaPublicationCopies.objectKey, copyKey))
        .limit(1);
      if (!existing.length) return false;

      // A committed reference wins, including when the caller did not receive the commit response.
      try {
        await tx.transaction(async (savepoint) => {
          await savepoint
            .delete(mediaAssetsTable)
            .where(and(eq(mediaAssetsTable.bucket, publicBucket), eq(mediaAssetsTable.objectKey, copyKey)));
        });
        return true;
      } catch (error) {
        if (pgErrorCode(error) !== '23503') throw error;
        await tx
          .update(mediaAssetsTable)
          .set({ publicationPending: false })
          .where(and(eq(mediaAssetsTable.bucket, publicBucket), eq(mediaAssetsTable.objectKey, copyKey)));
        await tx.delete(cmsMediaPublicationCopies).where(eq(cmsMediaPublicationCopies.objectKey, copyKey));
        return false;
      }
    }),
  );
}

async function discardCopy(key: string) {
  if (!(await prepareMediaCopyCleanup(key))) return;
  if (isS3Media(key)) {
    await deleteS3Media(key);
  } else {
    const { error } = await storageClient().storage.from(publicBucket).remove([key]);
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
  try {
    const rows = await cmsDb()
      .select({ objectKey: cmsMediaPublicationCopies.objectKey })
      .from(cmsMediaPublicationCopies)
      .where(lt(cmsMediaPublicationCopies.cleanupAfter, new Date().toISOString()))
      .orderBy(asc(cmsMediaPublicationCopies.cleanupAfter))
      .limit(8);
    await finishCopies(
      rows.map(({ objectKey }) => objectKey),
      false,
    );
  } catch {
    // Cleanup is best-effort and retried on the next publication.
  }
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
    await withDbError(() =>
      cmsDb()
        .insert(cmsMediaPublicationCopies)
        .values({ objectKey: key, cleanupAfter: sql`now() + interval '15 minutes'` }),
    );
    onCopy(key);
    if (useS3) {
      await publishS3Media(asset.object_key, key, asset.mime);
    } else {
      const { error } = await storageClient()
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
