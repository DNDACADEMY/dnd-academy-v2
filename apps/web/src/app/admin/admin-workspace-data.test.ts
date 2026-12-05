import { beforeEach, expect, it, vi } from 'vitest';

import { readCohortEvents } from '@/lib/cms/admissions';
import { contentWorkspace, editableContent } from '@/lib/cms/content';
import { editableHome } from '@/lib/cms/home';
import {
  organizerSubmissionHistory,
  pendingSubmissionCount,
  submissionsEnabled,
  submissionWorkspace,
} from '@/lib/cms/submissions';
import { database } from '@/lib/cms/supabase';

import { adminNavigation } from './admin-navigation';
import { readAdminOverview } from './admin-overview-data';
import { loadAdminWorkspace } from './admin-workspace-data';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/admissions', () => ({ readCohortEvents: vi.fn<typeof readCohortEvents>() }));
vi.mock('@/lib/cms/content', () => ({
  contentWorkspace: vi.fn<typeof contentWorkspace>(),
  editableContent: vi.fn<typeof editableContent>(),
}));
vi.mock('@/lib/cms/home', () => ({ editableHome: vi.fn<typeof editableHome>() }));
vi.mock('@/lib/cms/submissions', () => ({
  organizerSubmissionHistory: vi.fn<typeof organizerSubmissionHistory>(),
  pendingSubmissionCount: vi.fn<typeof pendingSubmissionCount>(),
  submissionsEnabled: vi.fn<typeof submissionsEnabled>(),
  submissionWorkspace: vi.fn<typeof submissionWorkspace>(),
}));
vi.mock('@/lib/cms/supabase', () => ({ database: vi.fn<typeof database>() }));
vi.mock('./admin-overview-data', () => ({ readAdminOverview: vi.fn<typeof readAdminOverview>() }));

const active = { id: 900, ordinal: 16 };
const older = { id: 16, ordinal: 15 };

beforeEach(() => {
  vi.resetAllMocks();
  const cohorts = {
    select: () => cohorts,
    order: async () => ({ data: [active, older], error: null }),
  };
  const controls = {
    select: () => controls,
    eq: () => controls,
    maybeSingle: async () => ({ data: { cohort_id: active.id }, error: null }),
  };
  vi.mocked(database).mockReturnValue({
    from: (name: string) => {
      if (name === 'cohorts') return cohorts;
      if (name === 'recruitment_controls') return controls;
      throw new Error('Unexpected relation: ' + name);
    },
  } as unknown as ReturnType<typeof database>);
  vi.mocked(submissionsEnabled).mockReturnValue(true);
});

it('normalizes legacy DB ids without changing the active cohort and drops week when switching cohorts', async () => {
  vi.mocked(pendingSubmissionCount).mockResolvedValue({ total: 3, project: 1, review: 2, organizer: 0 });

  const workspace = await loadAdminWorkspace(
    { section: 'weekly-notices', cohort: '16', week: '12' },
    { id: 'actor', permissions: ['content'] },
  );

  expect(workspace.selected).toEqual(older);
  expect(workspace.active).toEqual(active);
  expect(workspace.canonicalHref).toBe('/admin?section=weekly-notices&tab=weekly&cohortNumber=15&week=12');
  expect(workspace.switcher.destinations[16]).toBe('/admin?section=weekly-notices&tab=weekly&cohortNumber=16');
  expect(pendingSubmissionCount).toHaveBeenCalledExactlyOnceWith('actor', older.id);
  expect(contentWorkspace).not.toHaveBeenCalled();
  expect(editableHome).not.toHaveBeenCalled();
  expect(readCohortEvents).not.toHaveBeenCalled();
  const navigation = adminNavigation({ ...workspace, waitingCount: workspace.pending?.total });
  expect(navigation.groups.flatMap(({ items }) => items).find(({ label }) => label === '제출 관리')?.count).toBe(3);
});

it.each([
  { permissions: ['admissions'] as const, enabled: true },
  { permissions: ['content'] as const, enabled: false },
])(
  'does not load restricted submission data for $permissions with enabled=$enabled',
  async ({ permissions, enabled }) => {
    vi.mocked(submissionsEnabled).mockReturnValue(enabled);

    const workspace = await loadAdminWorkspace(
      { section: 'submissions', cohortNumber: '16', target: '42', view: 'organizers', linkState: 'issued' },
      { id: 'actor', permissions: [...permissions] },
    );

    expect(workspace.route.section).toBe('overview');
    expect(editableContent).not.toHaveBeenCalled();
    expect(submissionWorkspace).not.toHaveBeenCalled();
    expect(organizerSubmissionHistory).not.toHaveBeenCalled();
    expect(pendingSubmissionCount).not.toHaveBeenCalled();
    expect(readAdminOverview).toHaveBeenCalledTimes(1);
    expect(
      adminNavigation(workspace)
        .groups.flatMap(({ items }) => items)
        .map(({ label }) => label),
    ).not.toContain('제출 관리');
  },
);

it('loads the approval workspace with the ordinal and uses its waiting count for navigation', async () => {
  vi.mocked(submissionWorkspace).mockResolvedValue({
    view: 'approvals',
    cohortId: active.id,
    cohorts: [active, older],
    links: [],
    teams: [],
    jobs: [],
    waitingCount: 7,
  });

  const workspace = await loadAdminWorkspace(
    { section: 'submissions', cohortNumber: '16', view: 'approvals' },
    { id: 'actor', permissions: ['content'] },
  );

  expect(submissionWorkspace).toHaveBeenCalledExactlyOnceWith('actor', 'approvals', active.ordinal);
  expect(pendingSubmissionCount).not.toHaveBeenCalled();
  expect(workspace.panel?.section).toBe('submissions');
  const menu = adminNavigation({
    ...workspace,
    waitingCount: workspace.panel?.section === 'submissions' ? workspace.panel.data.waitingCount : undefined,
  });
  expect(menu.groups.flatMap(({ items }) => items).find(({ label }) => label === '제출 관리')).toMatchObject({
    count: 7,
    current: true,
  });
});

it('scopes organizer history to the selected cohort for counts and preserves filters in the canonical URL', async () => {
  const at = '2026-12-01T10:09:08.123456+00:00';
  const id = 'cc51572b-3220-45e6-a17b-8d35fd1b381e';
  vi.mocked(organizerSubmissionHistory).mockResolvedValue({
    view: 'organizers',
    cohortId: older.id,
    links: [],
    waitingCount: 2,
    nextCursor: null,
  });
  const workspace = await loadAdminWorkspace(
    {
      section: 'submissions',
      view: 'organizers',
      cohort: '15',
      linkLabel: '  운영진 %_  ',
      linkState: 'editing',
      linkBefore: at + '~' + id,
    },
    { id: 'actor', permissions: ['content'] },
  );

  expect(organizerSubmissionHistory).toHaveBeenCalledExactlyOnceWith('actor', older.ordinal, {
    label: '운영진 %_',
    state: 'editing',
    cursor: { at, id },
  });
  expect(submissionWorkspace).not.toHaveBeenCalled();
  expect(pendingSubmissionCount).not.toHaveBeenCalled();
  const canonical = new URL(workspace.canonicalHref, 'https://admin.invalid').searchParams;
  expect(canonical.get('cohortNumber')).toBe('15');
  expect(canonical.get('linkBefore')).toBe(at + '~' + id);
  expect(canonical.get('linkLabel')).toBe('운영진 %_');
  const switched = new URL(workspace.switcher.destinations[16], 'https://admin.invalid').searchParams;
  expect(switched.get('linkBefore')).toBeNull();
  expect(switched.get('linkLabel')).toBe('운영진 %_');
  expect(switched.get('linkState')).toBe('editing');
});
