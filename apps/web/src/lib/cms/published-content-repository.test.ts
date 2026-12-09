import { beforeEach, expect, it, vi } from 'vitest';

import { mediaAssets, publicBucket } from './media-assets';
import { publishedContent } from './published-content-repository';
import { rpc } from './supabase';

vi.mock('server-only', () => ({}));
vi.mock('./media-assets', async (actual) => {
  const original = await actual<typeof import('./media-assets')>();
  return {
    ...original,
    mediaAssets: vi.fn<typeof mediaAssets>(),
    publicMedia: vi.fn<(key: string) => string>((key) => `https://assets.dnd.ac/${key}`),
  };
});
vi.mock('./supabase', () => ({ rpc: vi.fn<typeof rpc>() }));

beforeEach(() => {
  vi.clearAllMocks();
});

it('fetches 80-item media asset chunks concurrently and keeps only ready public assets', async () => {
  const ids = Array.from({ length: 170 }, (_, index) => `asset-${index}`);
  vi.mocked(rpc).mockResolvedValue([
    {
      id: 1,
      images: ids.map((mediaId) => ({ mediaId })),
    },
  ]);

  const resolvers: Array<() => void> = [];
  vi.mocked(mediaAssets).mockImplementation(
    (chunk) =>
      new Promise((resolve) => {
        resolvers.push(() => {
          const map = new Map(
            chunk.map((id) => [
              id,
              {
                id,
                bucket: id === 'asset-0' ? 'cms-drafts' : publicBucket,
                object_key: `${id}.webp`,
                mime: 'image/webp' as const,
                bytes: 1024,
                sha256: '0'.repeat(64),
                display_name: null,
                ready: id !== 'asset-1',
              },
            ]),
          );
          resolve(map);
        });
      }),
  );

  const pending = publishedContent('project', 1);
  await vi.waitFor(() => {
    expect(mediaAssets).toHaveBeenCalledTimes(3);
  });
  expect(vi.mocked(mediaAssets).mock.calls.map(([chunk]) => chunk.length)).toEqual([80, 80, 10]);

  for (const finish of resolvers) finish();
  const result = await pending;

  expect(result.media.size).toBe(168);
  expect(result.media.has('asset-0')).toBe(false);
  expect(result.media.has('asset-1')).toBe(false);
  expect(result.media.get('asset-2')).toBe('https://assets.dnd.ac/asset-2.webp');
  expect(result.media.get('asset-169')).toBe('https://assets.dnd.ac/asset-169.webp');
});
