import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  listSlackMeetingMembers,
  scheduleSlackMessage,
  SlackBotError,
} from '@/lib/cms/slack-bot';
import type { StandaloneNotice } from '@/lib/cms/slack-notice-contract';
import {
  claimNoticeDelivery,
  claimNoticeResend,
  finishNoticeDelivery,
  readNoticeForDelivery,
  readStandaloneNoticeWorkspace,
  saveNoticeDraft,
  updateSentNoticeContent,
} from '@/lib/cms/slack-notice-repository';

import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  cancelScheduledSlackMessage: vi.fn<typeof cancelScheduledSlackMessage>(),
  listSlackChannels: vi.fn<typeof listSlackChannels>(),
  listSlackMeetingMembers: vi.fn<typeof listSlackMeetingMembers>(),
  scheduleSlackMessage: vi.fn<typeof scheduleSlackMessage>(),
}));
vi.mock('@/lib/cms/slack-notice-repository', () => ({
  claimNoticeDelivery: vi.fn<typeof claimNoticeDelivery>(),
  claimNoticeResend: vi.fn<typeof claimNoticeResend>(),
  finishNoticeDelivery: vi.fn<typeof finishNoticeDelivery>(),
  readNoticeForDelivery: vi.fn<typeof readNoticeForDelivery>(),
  readStandaloneNoticeWorkspace: vi.fn<typeof readStandaloneNoticeWorkspace>(),
  saveNoticeDraft: vi.fn<typeof saveNoticeDraft>(),
  updateSentNoticeContent: vi.fn<typeof updateSentNoticeContent>(),
}));

const url = 'https://dnd.ac/api/admin/standalone-notices?cohort=42';
const noticeId = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';
const ref = 'dad0c8a3-451c-433d-aae0-82276bf87e92';
const target = { cohortId: 42, noticeId };
const channel = { id: 'CTEST01', name: 'dnd-bot-테스트', isPrivate: true };
const draft: StandaloneNotice = {
  id: noticeId,
  created_at: '2026-12-04T00:00:00Z',
  cohort_id: 42,
  channel_id: channel.id,
  revision: 1,
  state: 'draft',
  title: 'OT & 준비물',
  body: '<자료>',
  slack_ts: null,
  sent_at: null,
  scheduled_at: null,
  slack_scheduled_id: null,
  delivery_ref: null,
};

function request(data: object) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cohortId: 42, noticeId, revision: 1, ...data }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('actor');
  vi.mocked(listSlackChannels).mockResolvedValue([channel]);
});

it('데이터 조회나 Slack 호출 전에 콘텐츠 권한을 먼저 확인한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);

  expect((await GET(new Request(url))).status).toBe(403);
  expect((await POST(request({ action: 'send' }))).status).toBe(403);
  expect(readStandaloneNoticeWorkspace).not.toHaveBeenCalled();
  expect(readNoticeForDelivery).not.toHaveBeenCalled();
  expect(claimNoticeDelivery).not.toHaveBeenCalled();
  expect(listSlackChannels).not.toHaveBeenCalled();
});

it('단독 공지 초안을 저장하기 전에 Slack 채널을 검증한다', async () => {
  vi.mocked(listSlackChannels).mockResolvedValue([]);

  const response = await POST(request({ action: 'save', title: draft.title, body: draft.body, channelId: channel.id }));
  expect(response.status).toBe(422);
  expect(saveNoticeDraft).not.toHaveBeenCalled();
});

it('선점한 단독 공지 리비전을 예약하고 Slack 예약 ID를 저장한다', async () => {
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice: draft, ordinal: 16, period: undefined });
  const future = Date.now() + 3_600_000;
  const local = new Date(future + 9 * 3_600_000).toISOString().slice(0, 16);
  const scheduledAt = Math.floor(future / 60_000) * 60_000;
  const saved: StandaloneNotice = { ...draft, revision: 3, state: 'scheduled' };
  vi.mocked(claimNoticeDelivery).mockResolvedValueOnce({ ...draft, revision: 2, delivery_ref: ref });
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce(saved);
  vi.mocked(scheduleSlackMessage).mockResolvedValue('slack-reservation');

  const response = await POST(request({ action: 'schedule', scheduledLocal: local }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ notice: saved });
  expect(readNoticeForDelivery).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target));
  expect(claimNoticeDelivery).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(target),
    'actor',
    'schedule',
    1,
    channel.id,
    new Date(scheduledAt).toISOString(),
  );
  expect(scheduleSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    'DND 16기 · 별도 공지\nOT & 준비물\n\n<자료>',
    scheduledAt / 1000,
    ref,
  );
  expect(finishNoticeDelivery).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target), 'schedule', 2, {
    outcome: 'scheduled',
    slackId: 'slack-reservation',
  });
});

it.each([
  { uncertain: false, outcome: 'scheduled' as const, message: 'Slack에서 예약을 취소하지 못했습니다.' },
  { uncertain: true, outcome: 'unknown' as const, message: undefined },
])('records a cancelled request with uncertain=$uncertain as $outcome', async ({ uncertain, outcome, message }) => {
  const reserved: StandaloneNotice = {
    ...draft,
    state: 'scheduled',
    scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const saved: StandaloneNotice = { ...reserved, revision: 3, state: outcome };
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice: reserved, ordinal: 16, period: undefined });
  vi.mocked(claimNoticeDelivery).mockResolvedValueOnce({
    ...reserved,
    revision: 2,
    slack_scheduled_id: 'reservation-1',
  });
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce(saved);
  vi.mocked(cancelScheduledSlackMessage).mockRejectedValue(new SlackBotError('cancel_error', undefined, uncertain));

  const response = await POST(request({ action: 'cancel' }));
  expect(await response.json()).toEqual({ notice: saved, ...(message ? { error: message } : {}) });
  expect(cancelScheduledSlackMessage).toHaveBeenCalledExactlyOnceWith(channel.id, 'reservation-1');
  expect(finishNoticeDelivery).toHaveBeenLastCalledWith(expect.objectContaining(target), 'cancel', 2, {
    outcome,
    slackId: null,
  });
});
