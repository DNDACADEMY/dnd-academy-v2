import { expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import { readRecruitmentAnalytics } from '@/lib/cms/recruitment-analytics';

import { GET } from './route';

vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/recruitment-analytics', () => ({
  readRecruitmentAnalytics: vi.fn<typeof readRecruitmentAnalytics>(),
}));

it('checks the admissions permission before every GA query, including a repeated request', async () => {
  vi.mocked(canAdmin).mockResolvedValueOnce('admin-id').mockResolvedValueOnce(null);
  vi.mocked(readRecruitmentAnalytics).mockResolvedValueOnce({ status: 'unconfigured' });
  const request = new Request('https://dnd.ac/api/admin/admissions/analytics?cohort=16');

  const response = await GET(request);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  await expect(response.json()).resolves.toEqual({ status: 'unconfigured' });
  expect((await GET(request)).status).toBe(403);
  expect(readRecruitmentAnalytics).toHaveBeenCalledExactlyOnceWith(16);
});
