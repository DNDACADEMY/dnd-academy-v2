import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  scheduleSlackMessage,
  SlackBotError,
} from '@/lib/cms/slack-bot';
import { database, rpc } from '@/lib/cms/supabase';

import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  cancelScheduledSlackMessage: vi.fn<typeof cancelScheduledSlackMessage>(),
  listSlackChannels: vi.fn<typeof listSlackChannels>(),
  scheduleSlackMessage: vi.fn<typeof scheduleSlackMessage>(),
}));
vi.mock('@/lib/cms/supabase', async (original) => ({
  ...(await original<typeof import('@/lib/cms/supabase')>()),
  database: vi.fn<typeof database>(),
  rpc: vi.fn<typeof rpc>(),
}));

const url = 'https://dnd.ac/api/admin/standalone-notices?cohort=42';
const noticeId = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';
const ref = 'dad0c8a3-451c-433d-aae0-82276bf87e92';
const key = { target_cohort: 42, target_id: noticeId };
const channel = { id: 'CTEST01', name: 'dnd-bot-테스트', isPrivate: true };
const draft = {
  id: noticeId,
  cohort_id: 42,
  channel_id: channel.id,
  revision: 1,
  state: 'draft',
  title: 'OT & 준비물',
  body: '<자료>',
};

function request(data: object) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cohortId: 42, noticeId, revision: 1, ...data }),
  });
}

function databaseRows(current: object) {
  const from = vi.fn<(name: string) => unknown>((name) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: name === 'cohorts' ? { ordinal: 16 } : current,
        error: null,
      }),
    };
    return query;
  });
  vi.mocked(database).mockReturnValue({ from } as unknown as ReturnType<typeof database>);
  return from;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('actor');
  vi.mocked(listSlackChannels).mockResolvedValue([channel]);
});

it('checks content permissions before reading data or contacting Slack', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);

  expect((await GET(new Request(url))).status).toBe(403);
  expect((await POST(request({ action: 'send' }))).status).toBe(403);
  expect(database).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
  expect(listSlackChannels).not.toHaveBeenCalled();
});

it('checks the Slack channel before saving a standalone draft', async () => {
  vi.mocked(listSlackChannels).mockResolvedValue([]);

  const response = await POST(request({ action: 'save', title: draft.title, body: draft.body, channelId: channel.id }));
  expect(response.status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
});

it('reserves the claimed standalone revision and stores the Slack reservation id using its own RPC contract', async () => {
  const db = databaseRows(draft);
  const future = Date.now() + 3_600_000;
  const local = new Date(future + 9 * 3_600_000).toISOString().slice(0, 16);
  const scheduledAt = Math.floor(future / 60_000) * 60_000;
  const saved = { ...draft, revision: 3, state: 'scheduled' };
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...draft, revision: 2, delivery_ref: ref })
    .mockResolvedValueOnce(saved);
  vi.mocked(scheduleSlackMessage).mockResolvedValue('slack-reservation');

  const response = await POST(request({ action: 'schedule', scheduledLocal: local }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ notice: saved });
  expect(db.mock.calls.map(([relation]) => relation)).toEqual(['standalone_slack_notices', 'cohorts']);
  expect(rpc).toHaveBeenNthCalledWith(1, 'claim_standalone_slack_notice', {
    ...key,
    actor: 'actor',
    expected_revision: 1,
    target_channel: channel.id,
    delivery_action: 'schedule',
    requested_at: new Date(scheduledAt).toISOString(),
  });
  expect(scheduleSlackMessage).toHaveBeenCalledExactlyOnceWith(
    channel.id,
    'DND 16기 · 별도 공지\nOT & 준비물\n\n<자료>',
    scheduledAt / 1000,
    ref,
  );
  expect(rpc).toHaveBeenNthCalledWith(2, 'finish_standalone_slack_notice', {
    ...key,
    expected_revision: 2,
    outcome: 'scheduled',
    slack_result: 'slack-reservation',
  });
});

it.each([
  { uncertain: false, outcome: 'scheduled', message: 'Slack에서 예약을 취소하지 못했습니다.' },
  { uncertain: true, outcome: 'unknown', message: undefined },
])('records a cancelled request with uncertain=$uncertain as $outcome', async ({ uncertain, outcome, message }) => {
  const reserved = { ...draft, state: 'scheduled', scheduled_at: new Date(Date.now() + 3_600_000).toISOString() };
  const saved = { ...reserved, revision: 3, state: outcome };
  databaseRows(reserved);
  vi.mocked(rpc)
    .mockResolvedValueOnce({ ...reserved, revision: 2, slack_scheduled_id: 'reservation-1' })
    .mockResolvedValueOnce(saved);
  vi.mocked(cancelScheduledSlackMessage).mockRejectedValue(new SlackBotError('cancel_error', undefined, uncertain));

  const response = await POST(request({ action: 'cancel' }));
  expect(await response.json()).toEqual({ notice: saved, ...(message ? { error: message } : {}) });
  expect(cancelScheduledSlackMessage).toHaveBeenCalledExactlyOnceWith(channel.id, 'reservation-1');
  expect(rpc).toHaveBeenLastCalledWith(
    'finish_standalone_slack_notice',
    expect.objectContaining({
      expected_revision: 2,
      outcome,
      slack_result: null,
    }),
  );
});
