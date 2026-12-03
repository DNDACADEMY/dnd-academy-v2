import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import { listSlackChannels, postSlackMessage, SlackBotError } from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';

import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  listSlackChannels: vi.fn<typeof listSlackChannels>(),
  postSlackMessage: vi.fn<typeof postSlackMessage>(),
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

function request(action: 'send' | 'save') {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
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
  const query = (data: object) => {
    const relation = {
      select: () => relation,
      eq: () => relation,
      maybeSingle: async () => ({ data, error: null }),
    };
    return relation;
  };
  vi.mocked(database).mockReturnValue({
    from: (name: string) => query(name === 'cohorts' ? { ordinal: 16 } : notice),
  } as unknown as ReturnType<typeof database>);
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
