import { beforeEach, expect, it, vi } from 'vitest';

import { readAdminCohortContext, readAdminOverviewWeeklyNotice, readCohortScheduleSummary } from './admin-workspace';
import { cmsDb } from './db';

vi.mock('server-only', () => ({}));
vi.mock('./db', () => ({ cmsDb: vi.fn<typeof cmsDb>() }));

function mockSelectSequence(results: unknown[][]) {
  let index = 0;
  const select = vi.fn<() => unknown>(() => {
    const rows = results[index++] ?? [];
    const chain = Object.assign(Promise.resolve(rows), {
      from: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
    });
    return chain;
  });
  vi.mocked(cmsDb).mockReturnValue({ select } as unknown as ReturnType<typeof cmsDb>);
  return { select };
}

beforeEach(() => {
  vi.clearAllMocks();
});

it('loads cohorts, active cohort, and optional event cohort in parallel', async () => {
  const { select } = mockSelectSequence([
    [
      { id: 42, ordinal: 16 },
      { id: 15, ordinal: 15 },
    ],
    [{ cohortId: 42 }],
    [{ cohortId: 15 }],
  ]);

  const context = await readAdminCohortContext(99);
  expect(select).toHaveBeenCalledTimes(3);
  expect(context).toEqual({
    cohorts: [
      { id: 42, ordinal: 16 },
      { id: 15, ordinal: 15 },
    ],
    activeCohortId: 42,
    eventCohortId: 15,
  });
});

it('returns weekly period with null notice when no notice exists yet in the left join', async () => {
  mockSelectSequence([
    [
      {
        week: 4,
        state: null,
        scheduled_at: null,
        delivery_ref: null,
        cohort_id: null,
        notice_week: null,
        revision: null,
      },
    ],
  ]);

  const result = await readAdminOverviewWeeklyNotice(42, '2026-12-09');
  expect(result).toEqual({ week: 4, notice: null });
});

it('returns weekly period with joined notice when notice exists', async () => {
  mockSelectSequence([
    [
      {
        week: 4,
        state: 'scheduled',
        scheduled_at: '2026-12-09T09:00:00Z',
        delivery_ref: '11111111-1111-1111-1111-111111111111',
        cohort_id: 42,
        notice_week: 4,
        revision: 2,
      },
    ],
  ]);

  const result = await readAdminOverviewWeeklyNotice(42, '2026-12-09');
  expect(result).toEqual({
    week: 4,
    notice: {
      state: 'scheduled',
      scheduled_at: '2026-12-09T09:00:00Z',
      delivery_ref: '11111111-1111-1111-1111-111111111111',
      cohort_id: 42,
      week: 4,
      revision: 2,
    },
  });
});

it('skips recruitment dates query when includeRecruitmentDates is false', async () => {
  const { select } = mockSelectSequence([[{ week: 1, starts_on: '2026-12-01', ends_on: '2026-12-07' }]]);

  const summary = await readCohortScheduleSummary(42, false);
  expect(select).toHaveBeenCalledTimes(1);
  expect(summary).toEqual({
    periods: [{ week: 1, starts_on: '2026-12-01', ends_on: '2026-12-07' }],
    recruitmentDates: null,
  });
});
