import { readApplicationCountDailyHistory, readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { readCohortRecruitment } from '@/lib/cms/recruitment';
import { database } from '@/lib/cms/supabase';

import { readAdminOverview } from './admin-overview-data';

vi.mock('@/lib/cms/application-count-snapshots', () => ({
  readApplicationCountDailyHistory: vi.fn<typeof readApplicationCountDailyHistory>(),
  readApplicationCounts: vi.fn<typeof readApplicationCounts>(),
}));
vi.mock('@/lib/cms/recruitment', () => ({ readCohortRecruitment: vi.fn<typeof readCohortRecruitment>() }));
vi.mock('@/lib/cms/supabase', () => ({ database: vi.fn<typeof database>() }));

const cohort = { id: 42, ordinal: 16 };
const now = Date.parse('2026-12-04T00:05:00+09:00');

function databaseFixture() {
  const rows: Record<string, object> = {
    cohort_week_periods: { week: 3 },
    weekly_slack_notices: { state: 'scheduled', scheduled_at: '2026-12-03T15:04:00Z' },
    home_state: { draft_id: 2, published_id: 1 },
  };
  const filters: [table: string, operator: string, field: string, value: string | number][] = [];
  const from = vi.fn<(table: string) => unknown>((table) => {
    const response = Promise.resolve({ data: rows[table] ?? null, error: null, count: 7 });
    const query = Object.assign(response, {
      select: () => query,
      order: () => query,
      limit: () => query,
      eq: compare('eq'),
      lte: compare('lte'),
      gte: compare('gte'),
      maybeSingle: () => response,
    });
    function compare(operator: string) {
      return (field: string, value: string | number) => {
        filters.push([table, operator, field, value]);
        return query;
      };
    }
    return query;
  });
  vi.mocked(database).mockReturnValue({ from } as unknown as ReturnType<typeof database>);
  return { from, filters };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readApplicationCounts).mockResolvedValue({
    hourAt: null,
    tracks: { designer: 'unconfigured', backend: 'unconfigured', frontend: 'unconfigured' },
  });
  vi.mocked(readApplicationCountDailyHistory).mockResolvedValue([]);
  vi.mocked(readCohortRecruitment).mockResolvedValue(null);
});

it('loads the selected cohort admissions data for admissions-only users and skips all content lookups', async () => {
  const { from, filters } = databaseFixture();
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
  expect(from.mock.calls.map(([table]) => table)).toEqual(['admission_events', 'slack_admissions_settings']);
  expect(filters).toContainEqual(['admission_events', 'gte', 'starts_at', '2026-12-03T15:05:00.000Z']);
});

it('resolves the content-only notice using the KST day and skips admissions lookups', async () => {
  const { from, filters } = databaseFixture();
  const data = await readAdminOverview({ cohort, activeCohort: cohort, hasContent: true, now });
  expect(data.admissions).toBeNull();
  expect(readApplicationCounts).not.toHaveBeenCalled();
  expect(readApplicationCountDailyHistory).not.toHaveBeenCalled();
  expect(readCohortRecruitment).not.toHaveBeenCalled();
  expect(from.mock.calls.map(([table]) => table)).toEqual([
    'cohort_week_periods',
    'project_revisions',
    'home_state',
    'weekly_slack_notices',
  ]);
  expect(filters).toContainEqual(['cohort_week_periods', 'lte', 'starts_on', '2026-12-04']);
  expect(filters).toContainEqual(['cohort_week_periods', 'gte', 'ends_on', '2026-12-04']);
  expect(filters).toContainEqual(['weekly_slack_notices', 'eq', 'cohort_id', 42]);
  expect(data.content).toMatchObject({ projects: 7, weekly: { week: 3, notice: { state: 'scheduled' } } });
});
