import { expect, it, vi } from 'vitest';

import { readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { canAdmin } from '@/lib/cms/permissions';

import { GET } from './route';

vi.mock('@/lib/cms/application-count-snapshots', () => ({
  readApplicationCounts: vi.fn<typeof readApplicationCounts>(),
}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));

it('checks admissions permission on each refresh before reading a sheet', async () => {
  vi.mocked(canAdmin).mockResolvedValueOnce('admin-id').mockResolvedValueOnce(null);
  const counts = {
    hourAt: null,
    tracks: {
      designer: { count: 3, readAt: '2026-12-01T00:00:00Z' },
      backend: 'unconfigured',
      frontend: 'unconfigured',
    },
  } as const;
  vi.mocked(readApplicationCounts).mockResolvedValue(counts);
  const input = new Request('https://dnd.ac/api/admin/admissions/counts?cohort=16');
  const initial = await GET(input);
  expect(initial.headers.get('Cache-Control')).toBe('private, no-store');
  await expect(initial.json()).resolves.toEqual(counts);
  expect((await GET(input)).status).toBe(403);
  expect(readApplicationCounts).toHaveBeenCalledExactlyOnceWith('admin-id', 16);
});
