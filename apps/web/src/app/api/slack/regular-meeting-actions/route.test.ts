import { createHmac } from 'node:crypto';

import { after } from 'next/server';

import { runRegularMeeting } from '@/lib/cms/regular-meeting-worker';
import { updateSlackMessage } from '@/lib/cms/slack-bot';
import { rpc } from '@/lib/cms/supabase';

import { POST } from './route';

vi.mock('next/server', () => ({ after: vi.fn<typeof after>() }));
vi.mock('@/lib/cms/regular-meeting-worker', () => ({ runRegularMeeting: vi.fn<typeof runRegularMeeting>() }));
vi.mock('@/lib/cms/slack-bot', () => ({ updateSlackMessage: vi.fn<typeof updateSlackMessage>() }));
vi.mock('@/lib/cms/supabase', () => ({ rpc: vi.fn<typeof rpc>() }));

const secret = 'mock-signing-secret';
const now = '2026-12-08T15:00:00.000Z';

async function runAfterResponse() {
  for (const [task] of vi.mocked(after).mock.calls) {
    await (typeof task === 'function' ? task() : task);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(updateSlackMessage).mockResolvedValue(undefined);
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  vi.stubEnv('DND_MEETING_SLACK_SIGNING_SECRET', secret);
  vi.stubEnv('DND_MEETING_SLACK_TEAM_ID', 'TWORKSPACE');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function request(key = secret, skew = 0) {
  const payload = {
    type: 'block_actions',
    user: { id: 'UMEMBER01' },
    team: { id: 'TWORKSPACE' },
    container: { channel_id: 'DDIRECT', message_ts: '1796745600.012345' },
    actions: [{ action_id: 'regular_meeting_confirm', value: '2026-12-09' }],
  };
  const body = new URLSearchParams({ payload: JSON.stringify(payload) });
  const timestamp = String(Date.now() / 1000 + skew);
  const signature = createHmac('sha256', key).update(`v0:${timestamp}:${body}`).digest('hex');
  return new Request('https://example.test/api/slack/regular-meeting-actions', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-slack-signature': 'v0=' + signature,
      'x-slack-request-timestamp': timestamp,
    },
    body,
  });
}

it('rejects invalid signatures and old requests before consulting the database', async () => {
  expect((await POST(request('wrong-secret'))).status).toBe(403);
  expect((await POST(request(secret, -301))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

it('uses the designated member and the server receipt time at the midnight boundary', async () => {
  vi.mocked(rpc).mockResolvedValue('expired');
  expect((await POST(request())).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('decide_regular_meeting', {
    day: '2026-12-09',
    member_id: 'UMEMBER01',
    confirmed: true,
    at_time: now,
  });
  await runAfterResponse();
  expect(runRegularMeeting).not.toHaveBeenCalled();
});

it('starts creating the Wednesday minutes immediately after acknowledging the approval', async () => {
  // 09:15 in Seoul on Tuesday, but the selected meeting is on Wednesday.
  vi.setSystemTime(new Date('2026-12-08T00:15:00.000Z'));
  vi.mocked(rpc).mockResolvedValueOnce('approved').mockResolvedValueOnce('unchanged');

  expect((await POST(request())).status).toBe(200);
  expect((await POST(request())).status).toBe(200);
  await runAfterResponse();
  expect(runRegularMeeting).toHaveBeenCalledExactlyOnceWith('2026-12-09');
});
