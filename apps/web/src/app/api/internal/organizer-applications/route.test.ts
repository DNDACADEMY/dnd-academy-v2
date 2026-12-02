import { afterEach, expect, it, vi } from 'vitest';

import { organizerApplicationSource, syncOrganizerApplications } from '@/lib/cms/organizer-applications';

import { POST } from './route';

vi.mock('@/lib/cms/organizer-applications', () => ({
  organizerApplicationSource: vi.fn<typeof organizerApplicationSource>(),
  syncOrganizerApplications: vi.fn<typeof syncOrganizerApplications>(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('accepts only the configured worker and the current hourly slot', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-02T13:01:00+09:00'));
  vi.stubEnv('DND_ORGANIZER_APPLICATION_WORKER_SECRET', 'test-worker-secret');
  vi.mocked(organizerApplicationSource).mockReturnValue({
    key: 'test',
    spreadsheetId: 'spreadsheet',
    tab: 'responses',
    timeZone: 'Asia/Dili',
    timestampHeader: '제출',
    nameHeader: '이름',
    positionHeader: '분야',
  });
  vi.mocked(syncOrganizerApplications).mockResolvedValue('saved');

  function request(authorization: string, hourAt: string) {
    return new Request('https://dnd.ac/api/internal/organizer-applications', {
      method: 'POST',
      headers: { authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hourAt }),
    });
  }

  const current = '2026-12-02T04:00:00Z';
  expect((await POST(request('Bearer invalid', current))).status).toBe(403);
  expect((await POST(request('Bearer test-worker-secret', '2026-12-02T03:00:00Z'))).status).toBe(422);
  const response = await POST(request('Bearer test-worker-secret', current));
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  await expect(response.json()).resolves.toEqual({ state: 'saved' });
  expect(syncOrganizerApplications).toHaveBeenCalledExactlyOnceWith(organizerApplicationSource(), current);
});
