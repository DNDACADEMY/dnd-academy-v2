import { beforeEach, expect, it, vi } from 'vitest';

import { DatabaseError } from '@/lib/cms/db';
import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  listSlackMeetingMembers,
  postSlackMessage,
  scheduleSlackMessage,
  SlackBotError,
  updateSlackMessage,
} from '@/lib/cms/slack-bot';
import type { WeeklyNotice } from '@/lib/cms/slack-notice-contract';
import {
  claimNoticeDelivery,
  claimNoticeResend,
  finishNoticeDelivery,
  readNoticeForDelivery,
  readWeeklyNoticeWorkspace,
  saveNoticeDraft,
  saveNoticePeriods,
  updateSentNoticeContent,
} from '@/lib/cms/slack-notice-repository';

import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  listSlackChannels: vi.fn<typeof listSlackChannels>(),
  listSlackMeetingMembers: vi.fn<typeof listSlackMeetingMembers>(),
  postSlackMessage: vi.fn<typeof postSlackMessage>(),
  scheduleSlackMessage: vi.fn<typeof scheduleSlackMessage>(),
  cancelScheduledSlackMessage: vi.fn<typeof cancelScheduledSlackMessage>(),
  updateSlackMessage: vi.fn<typeof updateSlackMessage>(),
}));
vi.mock('@/lib/cms/slack-notice-repository', () => ({
  claimNoticeDelivery: vi.fn<typeof claimNoticeDelivery>(),
  claimNoticeResend: vi.fn<typeof claimNoticeResend>(),
  finishNoticeDelivery: vi.fn<typeof finishNoticeDelivery>(),
  readNoticeForDelivery: vi.fn<typeof readNoticeForDelivery>(),
  readWeeklyNoticeWorkspace: vi.fn<typeof readWeeklyNoticeWorkspace>(),
  saveNoticeDraft: vi.fn<typeof saveNoticeDraft>(),
  saveNoticePeriods: vi.fn<typeof saveNoticePeriods>(),
  updateSentNoticeContent: vi.fn<typeof updateSentNoticeContent>(),
}));

const channel = { id: 'CTEST01', name: 'dnd-bot-테스트', isPrivate: true };
const notice: WeeklyNotice = {
  cohort_id: 16,
  week: 1,
  channel_id: channel.id,
  state: 'draft',
  revision: 1,
  title: '주간 공지 테스트',
  body: '팀별 일정 확인 부탁드립니다.',
  slack_ts: null,
  sent_at: null,
  scheduled_at: null,
  slack_scheduled_id: null,
  delivery_ref: null,
};
const target = { cohortId: 16, week: 1 };
const endpoint = 'https://dnd.ac/api/admin/weekly-notices';
const deliveryRef = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';

function request(action: 'send' | 'save' | 'schedule' | 'cancel', scheduledLocal?: string) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      scheduledLocal,
      cohortId: 16,
      week: 1,
      revision: 1,
      title: notice.title,
      body: notice.body,
      channelId: channel.id,
    }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('content-admin');
  vi.mocked(listSlackChannels).mockResolvedValue([channel]);
  vi.mocked(postSlackMessage).mockResolvedValue('123.456');
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice, ordinal: 16, period: undefined });
});

it('공지나 Slack 채널을 조회하기 전에 권한 없는 읽기·쓰기를 차단한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await GET(new Request(endpoint))).status).toBe(403);
  expect((await POST(request('send'))).status).toBe(403);
  expect(readWeeklyNoticeWorkspace).not.toHaveBeenCalled();
  expect(readNoticeForDelivery).not.toHaveBeenCalled();
  expect(listSlackChannels).not.toHaveBeenCalled();
});

it('Slack 메시지를 보내지 않고 초안을 저장한다', async () => {
  vi.mocked(saveNoticeDraft).mockResolvedValue(notice);
  expect((await POST(request('save'))).status).toBe(200);
  expect(saveNoticeDraft).toHaveBeenCalledWith('content-admin', expect.objectContaining({ channelId: channel.id }));
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('선점한 버전만 선택한 채널로 발송하고 Slack 영수증을 저장한다', async () => {
  vi.mocked(claimNoticeDelivery)
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'sending' })
    .mockRejectedValueOnce(new DatabaseError('40001'));
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce({
    ...notice,
    revision: 2,
    state: 'sent',
    slack_ts: '123.456',
  });
  expect((await POST(request('send'))).status).toBe(200);
  expect((await POST(request('send'))).status).toBe(409);
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    'DND 16기 · 1주차 공지\n주간 공지 테스트\n\n팀별 일정 확인 부탁드립니다.',
  );
  expect(finishNoticeDelivery).toHaveBeenCalledWith(expect.objectContaining(target), 'send', 2, {
    outcome: 'sent',
    slackId: '123.456',
  });
});

it('봇이 접근할 수 없는 채널은 거부한다', async () => {
  vi.mocked(listSlackChannels).mockResolvedValue([]);
  expect((await POST(request('send'))).status).toBe(422);
  expect(claimNoticeDelivery).not.toHaveBeenCalled();
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('모호한 Slack 타임아웃 시 재발송하지 않고 상태를 기록한다', async () => {
  vi.mocked(claimNoticeDelivery).mockResolvedValueOnce({ ...notice, revision: 2, state: 'sending' });
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce({ ...notice, state: 'unknown' });
  vi.mocked(postSlackMessage).mockRejectedValueOnce(new SlackBotError('network_error', undefined, true));
  await expect((await POST(request('send'))).json()).resolves.toEqual({ notice: { ...notice, state: 'unknown' } });
  expect(postSlackMessage).toHaveBeenCalledTimes(1);
  expect(finishNoticeDelivery).toHaveBeenLastCalledWith(expect.objectContaining(target), 'send', 2, {
    outcome: 'unknown',
    slackId: null,
  });
});

it('선택한 한국 시각으로 Slack 메시지를 예약하고 예약 영수증을 저장한다', async () => {
  const future = Date.now() + 3_600_000;
  const local = new Date(future + 9 * 3_600_000).toISOString().slice(0, 16);
  const expected = Math.floor(future / 60_000) * 60;
  vi.mocked(scheduleSlackMessage).mockResolvedValue('reservation-1');
  vi.mocked(claimNoticeDelivery).mockResolvedValueOnce({
    ...notice,
    revision: 2,
    state: 'scheduling',
    delivery_ref: deliveryRef,
  });
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce({ ...notice, revision: 2, state: 'scheduled' });

  expect((await POST(request('schedule', local))).status).toBe(200);
  expect(claimNoticeDelivery).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(target),
    'content-admin',
    'schedule',
    1,
    channel.id,
    new Date(expected * 1000).toISOString(),
  );
  expect(scheduleSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    expect.stringContaining('DND 16기'),
    expected,
    deliveryRef,
  );
  expect(finishNoticeDelivery).toHaveBeenLastCalledWith(expect.objectContaining(target), 'schedule', 2, {
    outcome: 'scheduled',
    slackId: 'reservation-1',
  });
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('Slack을 호출하기 전에 과거 시각 예약을 거부한다', async () => {
  expect((await POST(request('schedule', '2000-01-01T09:00'))).status).toBe(422);
  expect(listSlackChannels).not.toHaveBeenCalled();
  expect(scheduleSlackMessage).not.toHaveBeenCalled();
});

it('기존 Slack 예약을 취소하고 초안 상태로 되돌린다', async () => {
  const saved: WeeklyNotice = {
    ...notice,
    state: 'scheduled',
    scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice: saved, ordinal: 16, period: undefined });
  vi.mocked(claimNoticeDelivery).mockResolvedValueOnce({
    ...saved,
    revision: 2,
    state: 'cancelling',
    slack_scheduled_id: 'reservation-1',
  });
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce({ ...saved, revision: 2, state: 'draft' });

  expect((await POST(request('cancel'))).status).toBe(200);
  expect(cancelScheduledSlackMessage).toHaveBeenCalledExactlyOnceWith(channel.id, 'reservation-1');
  expect(finishNoticeDelivery).toHaveBeenLastCalledWith(expect.objectContaining(target), 'cancel', 2, {
    outcome: 'draft',
    slackId: null,
  });
});

it('발송 5분 이내에는 Slack을 호출하지 않고 취소를 차단한다', async () => {
  vi.mocked(readNoticeForDelivery).mockResolvedValue({
    notice: { ...notice, state: 'scheduled', scheduled_at: new Date(Date.now() + 120_000).toISOString() },
    ordinal: 16,
    period: undefined,
  });

  expect((await POST(request('cancel'))).status).toBe(422);
  expect(listSlackChannels).not.toHaveBeenCalled();
  expect(cancelScheduledSlackMessage).not.toHaveBeenCalled();
  expect(claimNoticeDelivery).not.toHaveBeenCalled();
});

it('0주차 공지 초안 저장을 허용한다', async () => {
  const weekZeroNotice: WeeklyNotice = { ...notice, week: 0, title: '[Week 0] 사전 준비' };
  vi.mocked(saveNoticeDraft).mockResolvedValueOnce(weekZeroNotice);

  const response = await POST(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save',
        cohortId: 16,
        week: 0,
        revision: 0,
        channelId: channel.id,
        title: '[Week 0] 사전 준비',
        body: '사전 준비 안내',
      }),
    }),
  );

  expect(response.status).toBe(200);
  expect(saveNoticeDraft).toHaveBeenCalledWith(
    'content-admin',
    expect.objectContaining({ action: 'save', cohortId: 16, week: 0 }),
  );
});

it('발송된 공지의 기존 Slack 메시지를 수정하고 내용을 저장한다', async () => {
  const sent: WeeklyNotice = {
    ...notice,
    state: 'sent',
    slack_ts: '1797917715.291519',
    sent_at: '2026-12-22T05:35:15.000Z',
  };
  const updated: WeeklyNotice = { ...sent, revision: 2, title: '수정된 공지', body: '*볼드* 본문' };
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice: sent, ordinal: 16, period: undefined });
  vi.mocked(updateSentNoticeContent).mockResolvedValueOnce(updated);

  const response = await POST(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update-sent',
        ...target,
        revision: 1,
        title: '수정된 공지',
        body: '*볼드* 본문',
      }),
    }),
  );

  expect(response.status).toBe(200);
  expect(updateSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    sent.slack_ts,
    'DND 16기 · 1주차 공지\n수정된 공지\n\n*볼드* 본문',
  );
  expect(updateSentNoticeContent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(target),
    'content-admin',
    1,
    '수정된 공지',
    '*볼드* 본문',
  );
});

it('발송된 공지를 새 메시지로 다시 발송한다', async () => {
  const sent: WeeklyNotice = {
    ...notice,
    state: 'sent',
    slack_ts: '1797917715.291519',
    sent_at: '2026-12-22T05:35:15.000Z',
  };
  const claimed: WeeklyNotice = {
    ...sent,
    revision: 2,
    state: 'sending',
    slack_ts: null,
    sent_at: null,
    title: '재발송 공지',
    body: '*다시* 발송',
  };
  const resent: WeeklyNotice = {
    ...claimed,
    revision: 3,
    state: 'sent',
    slack_ts: '1797920000.123456',
    sent_at: '2026-12-22T06:00:00.000Z',
  };
  vi.mocked(readNoticeForDelivery).mockResolvedValue({ notice: sent, ordinal: 16, period: undefined });
  vi.mocked(claimNoticeResend).mockResolvedValueOnce(claimed);
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1797920000.123456');
  vi.mocked(finishNoticeDelivery).mockResolvedValueOnce(resent);

  const response = await POST(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'resend',
        ...target,
        revision: 1,
        channelId: channel.id,
        title: '재발송 공지',
        body: '*다시* 발송',
      }),
    }),
  );

  expect(response.status).toBe(200);
  expect(claimNoticeResend).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(target),
    'content-admin',
    1,
    channel.id,
    '재발송 공지',
    '*다시* 발송',
  );
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    'DND 16기 · 1주차 공지\n재발송 공지\n\n*다시* 발송',
  );
  expect(finishNoticeDelivery).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target), 'resend', 2, {
    outcome: 'sent',
    slackId: '1797920000.123456',
  });
});
