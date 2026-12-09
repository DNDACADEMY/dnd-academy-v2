import { afterEach, expect, it, vi } from 'vitest';

import { cmsDb } from './db';
import { previewMedia, publicMedia } from './media-assets';
import { s3SignedRead } from './s3-media';
import { database } from './supabase';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (original) => ({
  ...(await original<typeof import('./db')>()),
  cmsDb: vi.fn<typeof cmsDb>(),
}));
vi.mock('./s3-media', () => ({
  isS3Media: (key: string) => key.startsWith('s3/'),
  s3PublicMedia: (key: string) => 'https://cdn.example.test/' + key.slice(3),
  s3SignedRead: vi.fn<typeof s3SignedRead>(),
}));
vi.mock('./supabase', async (original) => ({
  ...(await original<typeof import('./supabase')>()),
  database: vi.fn<typeof database>(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('resolves public media from either storage provider and escapes each legacy object key segment', () => {
  vi.stubEnv('DND_SUPABASE_URL', 'https://db.example.test');
  expect(publicMedia('program one/scoped #image.webp')).toBe(
    'https://db.example.test/storage/v1/object/public/cms-public/program%20one/scoped%20%23image.webp',
  );
  expect(publicMedia('s3/cms/published/sample.webp')).toBe('https://cdn.example.test/cms/published/sample.webp');
});

it('signs ready private assets in their own storage provider and omits unavailable drafts', async () => {
  vi.stubEnv('DND_SUPABASE_URL', 'https://db.example.test');
  vi.mocked(s3SignedRead).mockResolvedValue('https://signed.example.test/s3-test');
  const signedUrls = vi
    .fn<
      (
        keys: string[],
        expiresIn: number,
      ) => Promise<{
        data: { path: string; signedUrl?: string; error?: string }[];
        error: null;
      }>
    >()
    .mockResolvedValue({
      data: [
        { path: 'cached', signedUrl: 'https://signed.example.test/supabase' },
        { path: 'missing', error: 'not_found' },
      ],
      error: null,
    });
  const rows = [
    { id: 'one', object_key: 's3/cms/drafts/one.webp', bucket: 'cms-drafts', ready: true },
    { id: 'two', object_key: 'cached', bucket: 'cms-drafts', ready: true },
    { id: 'three', object_key: 'missing', bucket: 'cms-drafts', ready: true },
    { id: 'four', object_key: 'not-ready', bucket: 'cms-drafts', ready: false },
  ].map((row) => ({ ...row, mime: 'image/webp', display_name: null, bytes: 8, sha256: '0'.repeat(64) }));
  const where = vi.fn<() => Promise<typeof rows>>().mockResolvedValue(rows);
  vi.mocked(cmsDb).mockReturnValue({
    select: () => ({ from: () => ({ where }) }),
  } as unknown as ReturnType<typeof cmsDb>);
  vi.mocked(database).mockReturnValue({
    storage: { from: () => ({ createSignedUrls: signedUrls }) },
  } as unknown as ReturnType<typeof database>);

  expect(await previewMedia(['one', 'two', 'three', 'four', 'one'])).toEqual([
    { id: 'one', mime: 'image/webp', name: null, bytes: 8, url: 'https://signed.example.test/s3-test' },
    { id: 'two', mime: 'image/webp', name: null, bytes: 8, url: 'https://signed.example.test/supabase' },
  ]);
  expect(where).toHaveBeenCalledTimes(1);
  expect(s3SignedRead).toHaveBeenCalledExactlyOnceWith('s3/cms/drafts/one.webp');
  expect(signedUrls).toHaveBeenCalledExactlyOnceWith(['cached', 'missing'], 300);
});
