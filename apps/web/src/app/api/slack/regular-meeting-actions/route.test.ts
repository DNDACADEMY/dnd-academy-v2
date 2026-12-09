import { createHmac } from 'node:crypto';

import { after } from 'next/server';

import {
  canOpenRegularMeetingReschedule,
  decideRegularMeeting,
  rescheduleRegularMeeting,
} from '@/lib/cms/regular-meeting-repository';
import { runRegularMeeting } from '@/lib/cms/regular-meeting-worker';
import { openSlackView, updateSlackMessage } from '@/lib/cms/slack-bot';

import { POST } from './route';

vi.mock('next/server', () => ({ after: vi.fn<typeof after>() }));
vi.mock('@/lib/cms/regular-meeting-repository', () => ({
  canOpenRegularMeetingReschedule: vi.fn<typeof canOpenRegularMeetingReschedule>(),
  decideRegularMeeting: vi.fn<typeof decideRegularMeeting>(),
  rescheduleRegularMeeting: vi.fn<typeof rescheduleRegularMeeting>(),
}));
vi.mock('@/lib/cms/regular-meeting-worker', () => ({ runRegularMeeting: vi.fn<typeof runRegularMeeting>() }));
vi.mock('@/lib/cms/slack-bot', () => ({
  updateSlackMessage: vi.fn<typeof updateSlackMessage>(),
  openSlackView: vi.fn<typeof openSlackView>(),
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
  vi.mocked(canOpenRegularMeetingReschedule).mockResolvedValue(true);
  const response = await POST(request(secret, 0, changeSchedule));
  expect(response.status).toBe(200);
  expect(canOpenRegularMeetingReschedule).toHaveBeenCalledExactlyOnceWith(
    '2026-12-09',
    'UMEMBER01',
    '2026-12-08T00:00:00.000Z',
  );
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
  expect(decideRegularMeeting).not.toHaveBeenCalled();
});

it('does not reopen a closed or expired meeting from a stale button', async () => {
  vi.mocked(canOpenRegularMeetingReschedule).mockResolvedValue(false);
  expect((await POST(request(secret, 0, changeSchedule))).status).toBe(200);
  expect(openSlackView).not.toHaveBeenCalled();
});

it('approves the changed date and time on modal submission and publishes for that date', async () => {
  vi.mocked(rescheduleRegularMeeting).mockResolvedValueOnce('approved');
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
  expect(rescheduleRegularMeeting).toHaveBeenCalledExactlyOnceWith({
    day: '2026-12-09',
    memberId: 'UMEMBER01',
    newDay: '2026-12-11',
    newTime: '20:30',
    atTime: now,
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
  expect(decideRegularMeeting).not.toHaveBeenCalled();
});

it('uses the designated member and the server receipt time at the midnight boundary', async () => {
  vi.mocked(decideRegularMeeting).mockResolvedValue('expired');
  expect((await POST(request())).status).toBe(200);
  expect(decideRegularMeeting).toHaveBeenCalledExactlyOnceWith('2026-12-09', 'UMEMBER01', true, now);
  await runAfterResponse();
  expect(runRegularMeeting).not.toHaveBeenCalled();
});

it('starts creating the Wednesday minutes immediately after acknowledging the approval', async () => {
  vi.setSystemTime(new Date('2026-12-08T00:15:00.000Z'));
  vi.mocked(decideRegularMeeting).mockResolvedValueOnce('approved').mockResolvedValueOnce('unchanged');

  expect((await POST(request())).status).toBe(200);
  expect((await POST(request())).status).toBe(200);
  await runAfterResponse();
  expect(runRegularMeeting).toHaveBeenCalledExactlyOnceWith('2026-12-09');
});
