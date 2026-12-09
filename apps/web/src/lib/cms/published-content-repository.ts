import 'server-only';
import { cache } from 'react';

import type { ContentInput, ContentKind, ContentRecord } from './content-contract';
import { mediaAssets, publicBucket, publicMedia } from './media-assets';
import { rpc } from './supabase';

const mediaBatchSize = 80;

export function contentAssets(row: ContentInput) {
  return [row.thumbnailId, row.pdfId, ...(row.images ?? []).map((image) => image.mediaId)].filter((id): id is string =>
    Boolean(id),
  );
}

export const publishedContent = cache(async (kind: ContentKind, id?: number) => {
  const rows = await rpc<ContentRecord[]>('published_content', { kind, selected_id: id ?? null });
  const ids = [...new Set(rows.flatMap(contentAssets))];
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += mediaBatchSize) {
    chunks.push(ids.slice(start, start + mediaBatchSize));
  }
  const batches = await Promise.all(chunks.map((chunk) => mediaAssets(chunk)));
  const media = new Map<string, string>();
  for (const assets of batches) {
    for (const [assetId, asset] of assets) {
      if (asset.bucket === publicBucket && asset.ready) media.set(assetId, publicMedia(asset.object_key));
    }
  }
  return { rows, media };
});
