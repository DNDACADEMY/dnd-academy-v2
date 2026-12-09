import { beforeEach, expect, it, vi } from 'vitest';

import type { ContentRecord } from './content-contract';
import { readPublishedContentRows } from './content-repository';
import { mediaAssets, publicBucket } from './media-assets';
import { publishedContent } from './published-content-repository';

vi.mock('server-only', () => ({}));
vi.mock('./content-repository', () => ({
  readPublishedContentRows: vi.fn<typeof readPublishedContentRows>(),
}));
vi.mock('./media-assets', async (actual) => {
  const original = await actual<typeof import('./media-assets')>();
  return {
    ...original,
    mediaAssets: vi.fn<typeof mediaAssets>(),
    publicMedia: vi.fn<(key: string) => string>((key) => `https://assets.dnd.ac/${key}`),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

it('80건 단위 미디어 청크를 병렬로 조회하고 게시 완료된 공개 에셋만 반환한다', async () => {
  const ids = Array.from({ length: 170 }, (_, index) => `asset-${index}`);
  vi.mocked(readPublishedContentRows).mockResolvedValue([
    {
      id: 1,
      images: ids.map((mediaId) => ({ mediaId, legacyUrl: null })),
    } as unknown as ContentRecord,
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
