import { afterEach, expect, it, vi } from 'vitest';

import { readRecruitmentControls } from './recruitment';
import { readRecruitmentAnalytics } from './recruitment-analytics';

const { request } = vi.hoisted(() => ({ request: vi.fn<(options: unknown) => Promise<unknown>>() }));
vi.mock('google-auth-library', () => ({
  JWT: class {
    request = request;
  },
}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(callback: T) => callback }));
vi.mock('./recruitment', () => ({ readRecruitmentControls: vi.fn<typeof readRecruitmentControls>() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('uses the Seoul dates shared by the configured recruitment window and tracking period', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
  vi.stubEnv('DND_GA4_PROPERTY_ID', '12345');
  vi.stubEnv('DND_GA4_RECRUITMENT_TRACKING_START_DATE', '2026-12-02');
  vi.stubEnv('GOOGLE_CLIENT_EMAIL', 'fixture@example.com');
  vi.stubEnv('GOOGLE_PRIVATE_KEY', 'fixture');
  vi.mocked(readRecruitmentControls).mockResolvedValue({
    cohortId: 42,
    cohort: 16,
    version: 1,
    applicationMode: 'auto',
    passboardMode: 'auto',
    startsAt: '2026-11-15T15:00:00Z',
    endsAt: '2026-12-06T15:00:00Z',
    notificationUrl: 'https://example.com/notify',
    designerUrl: 'https://example.com/designer',
    developerUrl: 'https://example.com/developer',
    announcement: null,
  });
  const row = (metrics: string[], dimension?: string) => ({
    metricValues: metrics.map((value) => ({ value })),
    dimensionValues: dimension ? [{ value: dimension }] : [],
  });
  request.mockResolvedValue({
    data: {
      reports: [
        { rows: [row(['120', '0.125'])], metadata: { timeZone: 'Asia/Seoul' } },
        { rows: [row(['80'], 'instagram')] },
        { rows: [row(['8'], 'designer'), row(['9'], 'developer')] },
      ],
    },
  });

  await expect(readRecruitmentAnalytics(15)).resolves.toEqual({ status: 'cohort_unavailable' });
  expect(request).not.toHaveBeenCalled();
  await expect(readRecruitmentAnalytics(16)).resolves.toEqual({
    status: 'available',
    startDate: '2026-12-02',
    endDate: '2026-12-06',
    sessions: 120,
    formClickRate: 0.125,
    forms: { designer: 8, developer: 9 },
    sources: [{ source: 'instagram', sessions: 80 }],
    partial: false,
  });
  const dateRanges = [{ startDate: '2026-12-02', endDate: '2026-12-06' }];
  expect(request).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      data: {
        requests: [
          expect.objectContaining({
            dateRanges,
            metrics: [{ name: 'sessions' }, { name: 'sessionKeyEventRate:application_form_click' }],
          }),
          expect.objectContaining({ dateRanges }),
          expect.objectContaining({ dateRanges }),
        ],
      },
    }),
  );
});
