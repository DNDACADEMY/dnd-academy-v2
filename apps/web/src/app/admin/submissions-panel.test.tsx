import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resolveSubmissionView,
  type SubmissionApprovalsWorkspace,
  type SubmissionLink,
  type SubmissionTeamsWorkspace,
} from '@/lib/cms/submission-contract';

import { AdminRequestError, adminRequest } from './admin-request';
import { AdminSidebar } from './admin-sidebar';
import OverviewPanel from './overview-panel';
import SubmissionsPanel from './submissions-panel';

const router = vi.hoisted(() => ({ push: vi.fn<(href: string) => void>(), refresh: vi.fn<() => void>() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('./admin-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./admin-request')>()),
  adminRequest: vi.fn<typeof adminRequest>(),
}));
vi.mock('@/components/pages/SubmissionPreview', () => ({ default: () => null }));

const submitted: SubmissionLink = {
  id: 'review-1',
  kind: 'review',
  label: '후기 작성자',
  teamId: 'team-1',
  memberId: 'member-1',
  targetId: null,
  expiresAt: '2030-01-01T00:00:00+09:00',
  state: 'submitted',
  version: 1,
  savedAt: null,
  cohort: 16,
  teamNumber: 1,
  publishedId: null,
};

function teamWorkspace(): SubmissionTeamsWorkspace {
  return {
    view: 'teams',
    cohortId: 1,
    cohorts: [
      { id: 1, ordinal: 16 },
      { id: 2, ordinal: 15 },
    ],
    teams: [
      {
        id: 'team-1',
        number: 1,
        projectId: null,
        members: [{ id: 'member-1', name: '후기 작성자', position: '프론트엔드 개발자' }],
      },
      { id: 'team-2', number: 2, projectId: 0, members: [] },
      { id: 'team-3', number: 3, projectId: 1, members: [] },
    ],
    links: [submitted],
    waitingCount: 1,
  };
}

function approvalWorkspace(): SubmissionApprovalsWorkspace {
  const { cohortId, cohorts, teams, links, waitingCount } = teamWorkspace();
  return {
    view: 'approvals',
    cohortId,
    cohorts,
    teams: teams.map(({ id, number, projectId }) => ({ id, number, projectId })),
    links,
    jobs: [],
    waitingCount,
  };
}

function setView(view?: string) {
  window.history.replaceState(null, '', '/admin?section=submissions' + (view ? '&view=' + view : ''));
}

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');

describe('submission workspace', () => {
  afterEach(() => {
    if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    setView();
  });

  it('explains why reviews are waiting and removes already processing submissions from the approval list', () => {
    const data = approvalWorkspace();
    const { rerender } = render(<SubmissionsPanel workspace={data} />);
    expect(screen.getByText('프로젝트가 제출되면 후기를 함께 게시할 수 있습니다.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /승인 및 게시/ })).not.toBeInTheDocument();
    rerender(
      <SubmissionsPanel
        workspace={{ ...data, waitingCount: 0, jobs: [{ id: 'job-1', linkIds: [submitted.id], state: 'processing' }] }}
      />,
    );
    expect(screen.getByText('게시 중')).toBeVisible();
    expect(adminRequest).toHaveBeenCalledWith(
      'submissions',
      { action: 'publicationStatus', jobId: 'job-1' },
      expect.any(AbortSignal),
    );
    expect(screen.queryByRole('button', { name: '게시 요청 다시 보내기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '제출안 검토' })).not.toBeInTheDocument();
  });

  it('reviews the team once, gates conflicts, and closes a stale proposal without retrying approval', async () => {
    const data = approvalWorkspace();
    data.teams[0].projectId = 0;
    const fingerprint = 'a'.repeat(64);
    vi.mocked(adminRequest)
      .mockResolvedValueOnce({
        fingerprint,
        conflicts: [{ id: submitted.id, field: 'description' }],
        reviews: [{ submission: submitted, draft: {}, changes: [] }],
        media: [],
      })
      .mockRejectedValueOnce(new AdminRequestError('다시 검토해 주세요.', 'REVIEW_REQUIRED'));

    render(<SubmissionsPanel workspace={data} />);
    expect(screen.queryByRole('button', { name: '확인한 1건 승인 및 게시' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1건 검토 및 승인' }));
    const approve = await screen.findByRole('button', { name: '확인한 1건 승인 및 게시' });
    expect(adminRequest).toHaveBeenCalledExactlyOnceWith('submissions', {
      action: 'reviewApproval',
      linkIds: [submitted.id],
    });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /충돌한 필드/ }));
    fireEvent.click(approve);

    expect(await screen.findByRole('alert')).toHaveTextContent('다시 검토해 주세요.');
    expect(screen.queryByRole('button', { name: '확인한 1건 승인 및 게시' })).not.toBeInTheDocument();
    expect(adminRequest).toHaveBeenLastCalledWith('submissions', {
      action: 'approve',
      linkIds: [submitted.id],
      reviewedFingerprint: fingerprint,
      acceptConflicts: true,
    });
    expect(adminRequest).toHaveBeenCalledTimes(2);
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('blocks issuing to the wrong connected project within the selected cohort', () => {
    setView('teams');
    render(<SubmissionsPanel workspace={teamWorkspace()} target={{ id: 0, name: '기존 프로젝트', kind: 'project' }} />);
    expect(screen.getByRole('heading', { name: '2조 작성 링크 발급' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /3조/ }));
    expect(screen.getByRole('button', { name: '링크 발급' })).toBeDisabled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('isolates organizer links from team operations and issues an organizer link with the selected deadline', async () => {
    setView('organizers');
    const organizerLink: SubmissionLink = {
      ...submitted,
      id: 'organizer-1',
      label: '운영진 기존 링크',
      kind: 'organizer',
      teamId: null,
      memberId: null,
    };
    vi.mocked(adminRequest).mockResolvedValue({
      id: 'organizer-2',
      label: '운영진 신규 링크',
      kind: 'organizer',
      path: '/submit-content/example#fixture',
    });
    render(
      <SubmissionsPanel
        workspace={{ view: 'organizers', cohortId: 1, waitingCount: 2, links: [organizerLink], nextCursor: null }}
      />,
    );
    expect(screen.getByRole('heading', { name: '운영진 링크 관리' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: '기수' })).not.toBeInTheDocument();
    expect(screen.queryByText(submitted.label)).not.toBeInTheDocument();
    expect(screen.getByText('운영진 기존 링크')).toBeVisible();
    expect(screen.getByRole('button', { name: /승인 대기.*2건/ })).toBeVisible();
    fireEvent.change(screen.getByLabelText('마감 시각 (한국시간)'), { target: { value: '2030-02-01T12:00' } });
    fireEvent.click(screen.getByRole('button', { name: '링크 발급' }));
    await screen.findByRole('heading', { name: '이번에 발급한 링크' });
    expect(adminRequest).toHaveBeenCalledWith('submissions', {
      action: 'issue',
      kind: 'organizer',
      expiresAt: '2030-02-01T12:00:00+09:00',
      targetId: null,
      label: '새 운영진 소개',
      position: '개발',
      archived: false,
    });
    expect(screen.getByRole('textbox', { name: '운영진 신규 링크' })).toHaveValue(
      new URL('/submit-content/example#fixture', window.location.origin).href,
    );
  });

  it('sends organizer filters to the server URL and resets the cursor on a new search', () => {
    const at = '2026-12-01T10:09:08.123456+00:00';
    const current = 'cc51572b-3220-45e6-a17b-8d35fd1b381e';
    const next = 'cc51572b-3220-45e6-a17b-8d35fd1b381d';
    const query = new URLSearchParams({
      section: 'submissions',
      view: 'organizers',
      cohortNumber: '16',
      linkLabel: '%_',
      linkState: 'issued',
      linkBefore: at + '~' + current,
    });
    window.history.replaceState(null, '', '/admin?' + query);
    render(
      <SubmissionsPanel
        workspace={{
          view: 'organizers',
          cohortId: 900,
          waitingCount: 1,
          nextCursor: { at, id: next },
          links: [],
        }}
      />,
    );

    const href = (name: string) => new URL((screen.getByRole('link', { name }) as HTMLAnchorElement).href).searchParams;
    expect(href('다음 페이지').get('linkBefore')).toBe(at + '~' + next);
    expect(href('다음 페이지').get('linkLabel')).toBe('%_');
    expect(href('다음 페이지').get('linkState')).toBe('issued');
    expect(href('첫 페이지').has('linkBefore')).toBe(false);
    fireEvent.change(screen.getByRole('searchbox', { name: '링크 이름 검색' }), { target: { value: '새 링크' } });
    fireEvent.change(screen.getByRole('combobox', { name: '발급 내역 상태' }), { target: { value: 'revoked' } });
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    const sought = new URL(router.push.mock.calls[0][0], window.location.origin).searchParams;
    expect(Object.fromEntries(sought)).toEqual({
      section: 'submissions',
      view: 'organizers',
      cohortNumber: '16',
      linkLabel: '새 링크',
      linkState: 'revoked',
    });
    expect(adminRequest).not.toHaveBeenCalled();
  });

  it('renders the same waiting count in the sidebar, overview, and approval tab while a job is active', () => {
    const data = approvalWorkspace();
    data.links.push({
      ...submitted,
      id: 'organizer',
      label: '게시 중인 소개',
      kind: 'organizer',
      teamId: null,
      memberId: null,
    });
    data.jobs = [{ id: 'job', state: 'processing', linkIds: ['organizer'] }];
    render(
      <>
        <AdminSidebar
          overviewHref="/admin"
          controls={null}
          groups={[
            {
              label: '콘텐츠',
              items: [{ label: '제출 관리', href: '/admin?section=submissions', count: 1 }],
            },
          ]}
        />
        <OverviewPanel
          data={{ admissions: null, content: null, now: Date.now(), today: '2026-12-05' }}
          waiting={{ total: 1, review: 1, project: 0, organizer: 0 }}
        />
        <SubmissionsPanel workspace={data} />
      </>,
    );
    expect(within(screen.getByRole('navigation', { name: '관리 메뉴' })).getByLabelText('승인 대기 1건')).toBeVisible();
    expect(screen.getByText('제출 승인 대기', { selector: 'dt' }).parentElement).toHaveTextContent('1건');
    expect(screen.getByRole('button', { name: /승인 대기.*1건/ })).toBeVisible();
    expect(screen.getByText('프로젝트 제출 대기', { selector: 'dt' }).parentElement).toHaveTextContent('1건');
    expect(screen.getByText('게시 처리 중', { selector: 'dt' }).parentElement).toHaveTextContent('1건');
  });

  it('extends an existing link with a separate deadline scoped to the chosen link', async () => {
    setView('teams');
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    });
    vi.mocked(adminRequest).mockResolvedValue({ changed: 1 });
    const data = teamWorkspace();
    data.links = [{ ...submitted, state: 'issued' }];
    render(<SubmissionsPanel workspace={data} />);
    fireEvent.change(screen.getByLabelText('마감 시각 (한국시간)'), { target: { value: '2030-02-01T12:00' } });
    fireEvent.click(screen.getByRole('button', { name: '연장' }));
    const dialog = screen.getByRole('dialog', { name: '링크 기한 연장' });
    fireEvent.change(within(dialog).getByLabelText('새 마감 시각 (한국시간)'), {
      target: { value: '2030-01-04T15:30' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '기한 연장' }));
    await screen.findByText('1건의 링크 기한을 연장했습니다.');
    expect(adminRequest).toHaveBeenCalledExactlyOnceWith('submissions', {
      action: 'extend',
      scope: 'link',
      id: submitted.id,
      expiresAt: '2030-01-04T15:30:00+09:00',
    });
    expect(screen.getByLabelText('마감 시각 (한국시간)')).toHaveValue('2030-02-01T12:00');
  });

  it('navigates on the server and keeps the target and cohort in the URL', () => {
    window.history.replaceState(null, '', '/admin?section=submissions&cohort=16&kind=project&target=0');
    render(<SubmissionsPanel workspace={teamWorkspace()} />);
    fireEvent.click(screen.getByRole('button', { name: /운영진 링크 관리/ }));
    expect(router.push).toHaveBeenCalledWith(
      '/admin?section=submissions&kind=project&target=0&view=organizers&cohortNumber=16',
    );
    expect(window.location.search).toBe('?section=submissions&cohort=16&kind=project&target=0');
    expect(resolveSubmissionView(undefined, 'project')).toBe('teams');
    expect(resolveSubmissionView(undefined, 'organizer')).toBe('organizers');
    expect(resolveSubmissionView('approvals', 'organizer')).toBe('approvals');
    expect(resolveSubmissionView('unknown')).toBe('approvals');
  });
});
