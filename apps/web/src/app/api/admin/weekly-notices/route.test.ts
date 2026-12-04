import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import {
  listSlackChannels,
  postSlackMessage,
  scheduleSlackMessage,
  cancelScheduledSlackMessage,
  SlackBotError,
} from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';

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
vi.mock('@/lib/cms/supabase', async (original) => ({
  ...(await original<typeof import('@/lib/cms/supabase')>()),
  database: vi.fn<typeof database>(),
  rpc: vi.fn<typeof rpc>(),
}));

const channel = { id: 'CTEST01', name: 'dnd-bot-테스트', isPrivate: true };
const notice = {
  cohort_id: 16,
  week: 1,
  channel_id: channel.id,
  state: 'draft',
  revision: 1,
  title: '주간 공지 테스트',
  body: '팀별 일정 확인 부탁드립니다.',
};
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

function mockNotice(current: object) {
  const query = (data: object | null) => {
    const relation = {
      select: () => relation,
      eq: () => relation,
      maybeSingle: async () => ({ data, error: null }),
    };
    return relation;
  };
  vi.mocked(database).mockReturnValue({
    from: (name: string) =>
      query(name === 'cohorts' ? { ordinal: 16 } : name === 'cohort_week_periods' ? null : current),
  } as unknown as ReturnType<typeof database>);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('content-admin');
  vi.mocked(listSlackChannels).mockResolvedValue([channel]);
  vi.mocked(postSlackMessage).mockResolvedValue('123.456');
  mockNotice(notice);
});

it('blocks unauthorized reads and writes before loading notices or Slack channels', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await GET(new Request(endpoint))).status).toBe(403);
  expect((await POST(request('send'))).status).toBe(403);
  expect(database).not.toHaveBeenCalled();
  expect(listSlackChannels).not.toHaveBeenCalled();
});

it('saves a draft without sending a Slack message', async () => {
  vi.mocked(rpc).mockResolvedValue(notice);
  expect((await POST(request('save'))).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('save_weekly_slack_notice', expect.objectContaining({ target_channel: channel.id }));
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('sends only the claimed version to the selected channel and saves the Slack receipt', async () => {
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'sending' })
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'sent', slack_ts: '123.456' })
    .mockRejectedValueOnce(new DatabaseError('40001'));
  expect((await POST(request('send'))).status).toBe(200);
  expect((await POST(request('send'))).status).toBe(409);
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    'DND 16기 · 1주차 공지\n주간 공지 테스트\n\n팀별 일정 확인 부탁드립니다.',
    { plainText: true },
  );
  expect(rpc).toHaveBeenCalledWith(
    'finish_weekly_slack_notice',
    expect.objectContaining({
      expected_revision: 2,
      outcome: 'sent',
      message_ts: '123.456',
    }),
  );
});

it('rejects a channel the bot cannot access', async () => {
  vi.mocked(listSlackChannels).mockResolvedValue([]);
  expect((await POST(request('send'))).status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('records an ambiguous Slack timeout without repeating the send', async () => {
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'sending' })
    .mockResolvedValueOnce({ state: 'unknown' });
  vi.mocked(postSlackMessage).mockRejectedValueOnce(new SlackBotError('network_error', undefined, true));
  await expect((await POST(request('send'))).json()).resolves.toEqual({ notice: { state: 'unknown' } });
  expect(postSlackMessage).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenLastCalledWith('finish_weekly_slack_notice', expect.objectContaining({ outcome: 'unknown' }));
});

it('reserves the Slack message at the chosen Korean local time and saves the reservation receipt', async () => {
  const future = Date.now() + 3_600_000;
  const local = new Date(future + 9 * 3_600_000).toISOString().slice(0, 16);
  const expected = Math.floor(future / 60_000) * 60;
  vi.mocked(scheduleSlackMessage).mockResolvedValue('reservation-1');
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'scheduling', delivery_ref: deliveryRef })
    .mockResolvedValueOnce({ ...notice, revision: 2, state: 'scheduled' });

  expect((await POST(request('schedule', local))).status).toBe(200);
  expect(rpc).toHaveBeenNthCalledWith(
    1,
    'claim_tracked_weekly_notice_reservation',
    expect.objectContaining({ expected_revision: 1 }),
  );
  expect(scheduleSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    expect.stringContaining('DND 16기'),
    expected,
    deliveryRef,
  );
  expect(rpc).toHaveBeenLastCalledWith(
    'finish_weekly_notice_reservation',
    expect.objectContaining({
      outcome: 'scheduled',
      reservation_id: 'reservation-1',
    }),
  );
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('rejects a past reservation before loading Slack', async () => {
  expect((await POST(request('schedule', '2000-01-01T09:00'))).status).toBe(422);
  expect(listSlackChannels).not.toHaveBeenCalled();
  expect(scheduleSlackMessage).not.toHaveBeenCalled();
});

it('cancels the existing Slack reservation and returns it to a draft', async () => {
  const saved = { ...notice, state: 'scheduled', scheduled_at: new Date(Date.now() + 3_600_000).toISOString() };
  mockNotice(saved);
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...saved, revision: 2, state: 'cancelling', slack_scheduled_id: 'reservation-1' })
    .mockResolvedValueOnce({ ...saved, revision: 2, state: 'draft' });

  expect((await POST(request('cancel'))).status).toBe(200);
  expect(cancelScheduledSlackMessage).toHaveBeenCalledExactlyOnceWith(channel.id, 'reservation-1');
  expect(rpc).toHaveBeenLastCalledWith(
    'finish_weekly_notice_reservation',
    expect.objectContaining({
      outcome: 'draft',
      reservation_id: null,
    }),
  );
});

it('blocks cancellation within five minutes without calling Slack', async () => {
  mockNotice({ ...notice, state: 'scheduled', scheduled_at: new Date(Date.now() + 120_000).toISOString() });

  expect((await POST(request('cancel'))).status).toBe(422);
  expect(listSlackChannels).not.toHaveBeenCalled();
  expect(cancelScheduledSlackMessage).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
