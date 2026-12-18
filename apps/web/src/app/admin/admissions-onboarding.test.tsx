import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AdmissionsState } from '@/lib/cms/admissions-contract';
import type { OnboardingWorkspace } from '@/lib/cms/onboarding-contract';

import { AdmissionsOnboarding } from './admissions-onboarding';

const events: AdmissionsState['events'] = [
  {
    id: 160016,
    cohort_id: 16,
    name: 'DND 16기 합격 발표',
    starts_at: '2026-12-19T00:00:00+09:00',
    ends_at: null,
    ready: true,
    is_current: true,
  },
];

const workspaceFixture: OnboardingWorkspace = {
  cohort: { id: 16, ordinal: 16 },
  settings: {
    cohortId: 16,
    slackInviteUrl: 'https://join.slack.com/t/dnd/shared_invite/test',
    initialPassSubject: '[DND {{기수}}] 최종 합격',
    initialPassBody: '{{이름}}님 {{슬랙초대링크}}',
    waitlistPromotedSubject: '[DND {{기수}}] 추가 합격',
    waitlistPromotedBody: '{{이름}}님 추합 {{슬랙초대링크}}',
    updatedAt: null,
  },
  members: [
    {
      id: 1,
      cohortId: 16,
      applicationId: 101,
      position: 'DESIGNER',
      name: '김최초',
      email: 'pass@example.test',
      stage: 'CONFIRMED',
      entrySource: 'INITIAL_PASS',
      waitlistRank: null,
      slackStatus: 'PENDING',
      slackUserId: null,
      slackManualOverride: false,
      otStatus: 'PENDING',
      memo: '',
      initialPassEmail: null,
      waitlistPromotedEmail: null,
    },
    {
      id: 2,
      cohortId: 16,
      applicationId: null,
      position: 'BACKEND',
      name: '이내부',
      email: 'internal@example.test',
      stage: 'CONFIRMED',
      entrySource: 'INTERNAL',
      waitlistRank: null,
      slackStatus: 'JOINED',
      slackUserId: 'U2',
      slackManualOverride: false,
      otStatus: 'ATTENDING',
      memo: '내부 지원',
      initialPassEmail: null,
      waitlistPromotedEmail: null,
    },
    {
      id: 3,
      cohortId: 16,
      applicationId: 103,
      position: 'FRONTEND',
      name: '박예비',
      email: 'wait@example.test',
      stage: 'WAITLIST',
      entrySource: 'WAITLIST',
      waitlistRank: 1,
      slackStatus: 'PENDING',
      slackUserId: null,
      slackManualOverride: false,
      otStatus: 'PENDING',
      memo: '',
      initialPassEmail: null,
      waitlistPromotedEmail: null,
    },
    {
      id: 4,
      cohortId: 16,
      applicationId: 104,
      position: 'ANDROID',
      name: '최포기',
      email: 'quit@example.test',
      stage: 'WITHDRAWN',
      entrySource: 'INITIAL_PASS',
      waitlistRank: null,
      slackStatus: 'DEACTIVATE_NEEDED',
      slackUserId: 'U4',
      slackManualOverride: false,
      otStatus: 'ABSENT',
      memo: '슬랙 비활성화 필요',
      initialPassEmail: { status: 'SENT', sentAt: '2026-12-18T00:00:00Z', errorMessage: null },
      waitlistPromotedEmail: null,
    },
  ],
  summary: {
    confirmed: 2,
    waitlist: 1,
    withdrawn: 1,
    slackPending: 1,
    slackDeactivateNeeded: 1,
    emailUnsent: 1,
    byTrack: {
      APP: { confirmed: 0, waitlist: 0, withdrawn: 1 },
      BACKEND: { confirmed: 1, waitlist: 0, withdrawn: 0 },
      FRONTEND: { confirmed: 0, waitlist: 1, withdrawn: 0 },
      DESIGNER: { confirmed: 1, waitlist: 0, withdrawn: 0 },
    },
  },
  mailConfigured: true,
  slackConfigured: true,
};

describe('AdmissionsOnboarding', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('확정·예비·포기 3개 구역과 직군 필터를 렌더링하고 추합·포기·OT 수정·슬랙 동기화를 호출한다', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspaceFixture))
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 1 }))
      .mockResolvedValueOnce(Response.json(workspaceFixture))
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 3 }))
      .mockResolvedValueOnce(Response.json(workspaceFixture))
      .mockResolvedValueOnce(
        Response.json({ checked: 4, joined: 2, deactivateNeeded: 1, deactivated: 0, pending: 1, skippedManual: 0 }),
      )
      .mockResolvedValueOnce(Response.json(workspaceFixture));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));

    render(<AdmissionsOnboarding cohort={{ id: 16, ordinal: 16 }} events={events} />);

    expect(await screen.findByText('김최초')).toBeInTheDocument();
    expect(screen.getByText('이내부')).toBeInTheDocument();
    expect(screen.getByText('박예비')).toBeInTheDocument();
    expect(screen.getByText('최포기')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('직군 필터'), { target: { value: 'DESIGNER' } });
    expect(screen.getByText('김최초')).toBeInTheDocument();
    expect(screen.queryByText('이내부')).toBeNull();
    fireEvent.change(screen.getByLabelText('직군 필터'), { target: { value: 'ALL' } });

    fireEvent.change(screen.getByLabelText('김최초 OT 참석'), { target: { value: 'ATTENDING' } });
    expect(await screen.findByText('김최초 OT 참석 여부를 저장했습니다.')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === '/api/admin/admissions/onboarding' &&
          init?.method === 'POST' &&
          String(init.body).includes('"action":"update-member"') &&
          String(init.body).includes('"otStatus":"ATTENDING"'),
      ),
    ).toBe(true);

    const waitlistSection = screen.getByRole('heading', { name: /예비자/ }).closest('section') as HTMLElement;
    fireEvent.click(within(waitlistSection).getByRole('button', { name: '추합 승격' }));
    expect(await screen.findByText('박예비님을 추합 승격했습니다.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '슬랙 입장 동기화' }));
    expect(await screen.findByText(/슬랙 동기화 완료/)).toBeInTheDocument();
  });

  it('일괄 메일 발송 시 내부 지원자를 제외한 미발송 최초 합격자만 대상으로 전송한다', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspaceFixture))
      .mockResolvedValueOnce(
        Response.json({ sent: 1, failed: 0, skipped: 0, results: [{ memberId: 1, outcome: 'sent' }] }),
      )
      .mockResolvedValueOnce(Response.json(workspaceFixture));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));

    render(<AdmissionsOnboarding cohort={{ id: 16, ordinal: 16 }} events={events} />);
    expect(await screen.findByText('김최초')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /미발송 메일 일괄 발송/ }));
    expect(await screen.findByText(/메일 발송 완료: 성공 1건/)).toBeInTheDocument();
    const sendCall = fetchMock.mock.calls.find(([, init]) =>
      String(init?.body ?? '').includes('"action":"send-emails"'),
    );
    expect(sendCall).toBeDefined();
    expect(JSON.parse(String(sendCall?.[1]?.body))).toEqual({
      action: 'send-emails',
      cohortId: 16,
      templateKind: 'INITIAL_PASS',
      memberIds: [1],
    });
  });

  it('메일 설정 편집기에서 템플릿 탭 전환과 서식·변수 툴바 삽입이 동작한다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspaceFixture));
    vi.stubGlobal('fetch', fetchMock);

    render(<AdmissionsOnboarding cohort={{ id: 16, ordinal: 16 }} events={events} />);
    expect(await screen.findByText('김최초')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '메일 · 슬랙 설정' }));
    const bodyInput = screen.getByLabelText('메일 본문') as HTMLTextAreaElement;
    expect(bodyInput.value).toContain('{{이름}}님');

    fireEvent.click(screen.getByRole('button', { name: '+ 직군' }));
    expect(bodyInput.value).toContain('{{직군}}');

    fireEvent.click(screen.getByRole('tab', { name: '예비 추합 안내' }));
    expect((screen.getByLabelText('메일 제목') as HTMLInputElement).value).toBe('[DND {{기수}}] 추가 합격');
    expect((screen.getByLabelText('메일 본문') as HTMLTextAreaElement).value).toContain('추합');
  });

  it('이름·이메일 검색과 예비순위 인라인 수정이 동작한다', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspaceFixture))
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 3 }))
      .mockResolvedValueOnce(Response.json(workspaceFixture));
    vi.stubGlobal('fetch', fetchMock);

    render(<AdmissionsOnboarding cohort={{ id: 16, ordinal: 16 }} events={events} />);
    expect(await screen.findByText('박예비')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('온보딩 인원 검색'), { target: { value: 'wait@' } });
    expect(screen.getByText('박예비')).toBeInTheDocument();
    expect(screen.queryByText('김최초')).toBeNull();

    const rankInput = screen.getByLabelText('박예비 예비순위');
    fireEvent.change(rankInput, { target: { value: '2' } });
    fireEvent.blur(rankInput);
    expect(await screen.findByText('박예비 예비순위를 저장했습니다.')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([, init]) =>
          String(init?.body ?? '').includes('"action":"update-member"') &&
          String(init?.body ?? '').includes('"waitlistRank":2'),
      ),
    ).toBe(true);
  });
});
