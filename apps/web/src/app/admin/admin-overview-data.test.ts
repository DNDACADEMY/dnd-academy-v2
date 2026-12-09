import {
  readAdminOverviewHomeState,
  readAdminOverviewNextEvent,
  readAdminOverviewPublishedProjectCount,
  readAdminOverviewSlackSummary,
  readAdminOverviewWeeklyNotice,
} from '@/lib/cms/admin-workspace';
import { readApplicationCountDailyHistory, readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { readCohortRecruitment } from '@/lib/cms/recruitment';

import { readAdminOverview } from './admin-overview-data';

vi.mock('@/lib/cms/admin-workspace', () => ({
  readAdminOverviewHomeState: vi.fn<typeof readAdminOverviewHomeState>(),
  readAdminOverviewNextEvent: vi.fn<typeof readAdminOverviewNextEvent>(),
  readAdminOverviewPublishedProjectCount: vi.fn<typeof readAdminOverviewPublishedProjectCount>(),
  readAdminOverviewSlackSummary: vi.fn<typeof readAdminOverviewSlackSummary>(),
  readAdminOverviewWeeklyNotice: vi.fn<typeof readAdminOverviewWeeklyNotice>(),
}));
vi.mock('@/lib/cms/application-count-snapshots', () => ({
  readApplicationCountDailyHistory: vi.fn<typeof readApplicationCountDailyHistory>(),
  readApplicationCounts: vi.fn<typeof readApplicationCounts>(),
}));
vi.mock('@/lib/cms/recruitment', () => ({ readCohortRecruitment: vi.fn<typeof readCohortRecruitment>() }));

const cohort = { id: 42, ordinal: 16 };
const now = Date.parse('2026-12-04T00:05:00+09:00');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readApplicationCounts).mockResolvedValue({
    hourAt: null,
    tracks: { designer: 'unconfigured', backend: 'unconfigured', frontend: 'unconfigured' },
  });
  vi.mocked(readApplicationCountDailyHistory).mockResolvedValue([]);
  vi.mocked(readCohortRecruitment).mockResolvedValue(null);
  vi.mocked(readAdminOverviewNextEvent).mockResolvedValue(null);
  vi.mocked(readAdminOverviewSlackSummary).mockResolvedValue({ enabled: true, send_at: '09:00:00' });
  vi.mocked(readAdminOverviewWeeklyNotice).mockResolvedValue({
    week: 3,
    notice: {
      state: 'scheduled',
      scheduled_at: '2026-12-03T15:04:00Z',
      delivery_ref: null,
      cohort_id: 42,
      week: 3,
      revision: 1,
    },
  });
  vi.mocked(readAdminOverviewPublishedProjectCount).mockResolvedValue(7);
  vi.mocked(readAdminOverviewHomeState).mockResolvedValue({ draft_id: 2, published_id: 1 });
});

it('loads the selected cohort admissions data for admissions-only users and skips all content lookups', async () => {
  const data = await readAdminOverview({
    cohort,
    activeCohort: cohort,
    admissionsActor: 'admissions',
    hasContent: false,
    now,
  });
  expect(data.content).toBeNull();
  expect(readApplicationCounts).toHaveBeenCalledExactlyOnceWith('admissions', 16);
  expect(readApplicationCountDailyHistory).toHaveBeenCalledExactlyOnceWith('admissions', 16, '2026-12-04');
  expect(readCohortRecruitment).toHaveBeenCalledExactlyOnceWith(42);
  expect(readAdminOverviewNextEvent).toHaveBeenCalledExactlyOnceWith(42, '2026-12-03T15:05:00.000Z');
  expect(readAdminOverviewSlackSummary).toHaveBeenCalledTimes(1);
  expect(readAdminOverviewWeeklyNotice).not.toHaveBeenCalled();
  expect(readAdminOverviewPublishedProjectCount).not.toHaveBeenCalled();
  expect(readAdminOverviewHomeState).not.toHaveBeenCalled();
});

it('resolves the content-only notice using the KST day and skips admissions lookups', async () => {
  const data = await readAdminOverview({ cohort, activeCohort: cohort, hasContent: true, now });
  expect(data.admissions).toBeNull();
  expect(readApplicationCounts).not.toHaveBeenCalled();
  expect(readApplicationCountDailyHistory).not.toHaveBeenCalled();
  expect(readCohortRecruitment).not.toHaveBeenCalled();
  expect(readAdminOverviewNextEvent).not.toHaveBeenCalled();
  expect(readAdminOverviewSlackSummary).not.toHaveBeenCalled();
  expect(readAdminOverviewWeeklyNotice).toHaveBeenCalledExactlyOnceWith(42, '2026-12-04');
  expect(readAdminOverviewPublishedProjectCount).toHaveBeenCalledExactlyOnceWith(42);
  expect(readAdminOverviewHomeState).toHaveBeenCalledTimes(1);
  expect(data.content).toMatchObject({
    projects: 7,
    weekly: { week: 3, notice: { state: 'scheduled' } },
    home: { draft_id: 2, published_id: 1 },
  });
});
