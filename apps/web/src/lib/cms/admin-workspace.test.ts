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

it('기수 목록, 활성 기수, 선택적 이벤트 기수를 병렬로 조회한다', async () => {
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

it('왼쪽 조인에 공지가 아직 없으면 주간 기간과 null 공지를 반환한다', async () => {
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

it('공지가 존재하면 주간 기간과 조인된 공지를 반환한다', async () => {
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

it('includeRecruitmentDates가 false이면 모집 일정 조회를 건너뛴다', async () => {
  const { select } = mockSelectSequence([[{ week: 1, starts_on: '2026-12-01', ends_on: '2026-12-07' }]]);

  const summary = await readCohortScheduleSummary(42, false);
  expect(select).toHaveBeenCalledTimes(1);
  expect(summary).toEqual({
    periods: [{ week: 1, starts_on: '2026-12-01', ends_on: '2026-12-07' }],
    recruitmentDates: null,
  });
});
