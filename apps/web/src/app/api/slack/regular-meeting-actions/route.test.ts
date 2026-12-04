import { createHmac } from 'node:crypto';

import { after } from 'next/server';

import { runRegularMeeting } from '@/lib/cms/regular-meeting-worker';
import { openSlackView, updateSlackMessage } from '@/lib/cms/slack-bot';
import { rpc } from '@/lib/cms/supabase';

import { POST } from './route';

vi.mock('next/server', () => ({ after: vi.fn<typeof after>() }));
vi.mock('@/lib/cms/regular-meeting-worker', () => ({ runRegularMeeting: vi.fn<typeof runRegularMeeting>() }));
vi.mock('@/lib/cms/slack-bot', () => ({
  updateSlackMessage: vi.fn<typeof updateSlackMessage>(),
  openSlackView: vi.fn<typeof openSlackView>(),
}));
const meetingQuery = vi.hoisted(() => ({
  from: vi.fn<(table: string) => unknown>(),
  select: vi.fn<(columns: string) => unknown>(),
  eq: vi.fn<(column: string, value: string) => unknown>(),
  maybeSingle: vi.fn<() => Promise<{ data: { state: string; confirmation_date: string } | null; error: null }>>(),
}));
vi.mock('@/lib/cms/supabase', () => ({
  database: () => meetingQuery,
  rpc: vi.fn<typeof rpc>(),
}));

const secret = 'mock-signing-secret';
const now = '2026-12-08T15:00:00.000Z';

async function runAfterResponse() {
  for (const [task] of vi.mocked(after).mock.calls) {
    await (typeof task === 'function' ? task() : task);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  meetingQuery.from.mockReturnThis();
  meetingQuery.select.mockReturnThis();
  meetingQuery.eq.mockReturnThis();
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

const approval = {
  type: 'block_actions',
  user: { id: 'UMEMBER01' },
  team: { id: 'TWORKSPACE' },
  container: { channel_id: 'DDIRECT', message_ts: '1796745600.012345' },
  actions: [{ action_id: 'regular_meeting_confirm', value: '2026-12-09' }],
};
const changeSchedule = {
  ...approval,
  trigger_id: 'trigger-from-slack',
  actions: [{ action_id: 'regular_meeting_reschedule', value: '2026-12-09' }],
};

function request(key = secret, skew = 0, payload: object = approval) {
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

it('opens the meeting date and Korean time picker when the DM change button is clicked', async () => {
  vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
  meetingQuery.maybeSingle.mockResolvedValue({
    data: { state: 'awaiting', confirmation_date: '2026-12-08' },
    error: null,
  });
  const response = await POST(request(secret, 0, changeSchedule));
  expect(response.status).toBe(200);
  expect(meetingQuery.eq).toHaveBeenNthCalledWith(1, 'meeting_date', '2026-12-09');
  expect(meetingQuery.eq).toHaveBeenNthCalledWith(2, 'approver_id', 'UMEMBER01');
  expect(openSlackView).toHaveBeenCalledExactlyOnceWith(
    'trigger-from-slack',
    expect.objectContaining({
      callback_id: 'regular_meeting_reschedule_submit',
      blocks: expect.arrayContaining([
        expect.objectContaining({
          element: expect.objectContaining({ type: 'datepicker', initial_date: '2026-12-09' }),
        }),
        expect.objectContaining({ element: expect.objectContaining({ type: 'timepicker', timezone: 'Asia/Seoul' }) }),
      ]),
    }),
  );
  expect(rpc).not.toHaveBeenCalled();
});

it.each(['approved', 'skipped', 'sent', 'needs_review'])(
  'does not reopen a %s meeting from a stale button',
  async (state) => {
    vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
    meetingQuery.maybeSingle.mockResolvedValue({ data: { state, confirmation_date: '2026-12-08' }, error: null });
    expect((await POST(request(secret, 0, changeSchedule))).status).toBe(200);
    expect(openSlackView).not.toHaveBeenCalled();
  },
);

it('does not reopen a rescheduled or missing request', async () => {
  meetingQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
  expect((await POST(request(secret, 0, changeSchedule))).status).toBe(200);
  expect(openSlackView).not.toHaveBeenCalled();
});

it('does not reopen an awaiting request at midnight in Korea', async () => {
  meetingQuery.maybeSingle.mockResolvedValue({
    data: { state: 'awaiting', confirmation_date: '2026-12-08' },
    error: null,
  });
  expect((await POST(request(secret, 0, changeSchedule))).status).toBe(200);
  expect(openSlackView).not.toHaveBeenCalled();
});

it('approves the changed date and time on modal submission and publishes for that date', async () => {
  vi.mocked(rpc).mockResolvedValueOnce('approved');
  const response = await POST(
    request(secret, 0, {
      type: 'view_submission',
      user: approval.user,
      team: approval.team,
      view: {
        callback_id: 'regular_meeting_reschedule_submit',
        private_metadata: JSON.stringify({ day: '2026-12-09', container: approval.container }),
        state: {
          values: {
            meeting_date: { value: { selected_date: '2026-12-11' } },
            meeting_time: { value: { selected_time: '20:30' } },
          },
        },
      },
    }),
  );
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('reschedule_regular_meeting', {
    day: '2026-12-09',
    member_id: 'UMEMBER01',
    new_day: '2026-12-11',
    new_time: '20:30',
    at_time: now,
  });
  await runAfterResponse();
  expect(runRegularMeeting).toHaveBeenCalledExactlyOnceWith('2026-12-11');
  expect(updateSlackMessage).toHaveBeenCalledWith(
    'DDIRECT',
    '1796745600.012345',
    expect.stringContaining('오후 8시 30분'),
  );
});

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
