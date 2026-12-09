import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  postSlackMessage,
  scheduleSlackMessage,
  SlackBotError,
} from '@/lib/cms/slack-bot';
import type { WeeklyNotice } from '@/lib/cms/slack-notice-contract';
import {
  claimNoticeDelivery,
  finishNoticeDelivery,
  readNoticeForDelivery,
  readWeeklyNoticeWorkspace,
  saveNoticeDraft,
  saveNoticePeriods,
} from '@/lib/cms/slack-notice-repository';
import { DatabaseError } from '@/lib/cms/supabase';

import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  listSlackChannels: vi.fn<typeof listSlackChannels>(),
  postSlackMessage: vi.fn<typeof postSlackMessage>(),
  scheduleSlackMessage: vi.fn<typeof scheduleSlackMessage>(),
  cancelScheduledSlackMessage: vi.fn<typeof cancelScheduledSlackMessage>(),
}));
vi.mock('@/lib/cms/slack-notice-repository', () => ({
  claimNoticeDelivery: vi.fn<typeof claimNoticeDelivery>(),
  finishNoticeDelivery: vi.fn<typeof finishNoticeDelivery>(),
  readNoticeForDelivery: vi.fn<typeof readNoticeForDelivery>(),
  readWeeklyNoticeWorkspace: vi.fn<typeof readWeeklyNoticeWorkspace>(),
  saveNoticeDraft: vi.fn<typeof saveNoticeDraft>(),
  saveNoticePeriods: vi.fn<typeof saveNoticePeriods>(),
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

it('blocks unauthorized reads and writes before loading notices or Slack channels', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await GET(new Request(endpoint))).status).toBe(403);
  expect((await POST(request('send'))).status).toBe(403);
  expect(readWeeklyNoticeWorkspace).not.toHaveBeenCalled();
  expect(readNoticeForDelivery).not.toHaveBeenCalled();
  expect(listSlackChannels).not.toHaveBeenCalled();
});

it('saves a draft without sending a Slack message', async () => {
  vi.mocked(saveNoticeDraft).mockResolvedValue(notice);
  expect((await POST(request('save'))).status).toBe(200);
  expect(saveNoticeDraft).toHaveBeenCalledWith('content-admin', expect.objectContaining({ channelId: channel.id }));
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('sends only the claimed version to the selected channel and saves the Slack receipt', async () => {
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
    { plainText: true },
  );
  expect(finishNoticeDelivery).toHaveBeenCalledWith(expect.objectContaining(target), 'send', 2, {
    outcome: 'sent',
    slackId: '123.456',
  });
});

it('rejects a channel the bot cannot access', async () => {
  vi.mocked(listSlackChannels).mockResolvedValue([]);
  expect((await POST(request('send'))).status).toBe(422);
  expect(claimNoticeDelivery).not.toHaveBeenCalled();
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('records an ambiguous Slack timeout without repeating the send', async () => {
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

it('reserves the Slack message at the chosen Korean local time and saves the reservation receipt', async () => {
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

it('rejects a past reservation before loading Slack', async () => {
  expect((await POST(request('schedule', '2000-01-01T09:00'))).status).toBe(422);
  expect(listSlackChannels).not.toHaveBeenCalled();
  expect(scheduleSlackMessage).not.toHaveBeenCalled();
});

it('cancels the existing Slack reservation and returns it to a draft', async () => {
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

it('blocks cancellation within five minutes without calling Slack', async () => {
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
