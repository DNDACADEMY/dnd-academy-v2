import { createMeetingMinutes } from './meeting-notion';
import {
  claimRegularMeeting,
  claimRegularMeetingReminder,
  finishRegularMeeting,
  finishRegularMeetingReminder,
} from './regular-meeting-repository';
import { runRegularMeeting, runRegularMeetingReminder } from './regular-meeting-worker';
import { postSlackMessage } from './slack-bot';
import { requireNoticeChannel } from './slack-notice-delivery';

vi.mock('./meeting-notion', () => ({ createMeetingMinutes: vi.fn<typeof createMeetingMinutes>() }));
vi.mock('./regular-meeting-repository', () => ({
  claimRegularMeeting: vi.fn<typeof claimRegularMeeting>(),
  claimRegularMeetingReminder: vi.fn<typeof claimRegularMeetingReminder>(),
  finishRegularMeeting: vi.fn<typeof finishRegularMeeting>(),
  finishRegularMeetingReminder: vi.fn<typeof finishRegularMeetingReminder>(),
}));
vi.mock('./slack-bot', () => ({ postSlackMessage: vi.fn<typeof postSlackMessage>() }));
vi.mock('./slack-notice-delivery', () => ({ requireNoticeChannel: vi.fn<typeof requireNoticeChannel>() }));

const meeting_date = '2026-12-09';
const claim = { meeting_date, approver_id: 'UMEMBER', channel_id: 'CSELECTED', meeting_time: '21:00:00' };
const page = 'https://www.notion.so/meeting';

beforeEach(() => vi.resetAllMocks());

it('sends the confirmation DM without creating a Notion page or posting the channel announcement', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, state: 'requesting' });
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1796745600.000001');

  expect(await runRegularMeeting()).toBe('requested');
  expect(createMeetingMinutes).not.toHaveBeenCalled();
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    'UMEMBER',
    expect.objectContaining({
      text: expect.stringMatching(/회의는 운영진 디스코드 채널에서 진행합니다\.\n.*수요일 오전 0시/),
    }),
  );
});

it('posts the page only after approval and persists the announcement receipt', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, state: 'publishing' });
  vi.mocked(createMeetingMinutes).mockResolvedValueOnce(page);
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1796745600.000001');

  expect(await runRegularMeeting(meeting_date)).toBe('sent');
  expect(claimRegularMeeting).toHaveBeenCalledExactlyOnceWith(meeting_date);
  expect(createMeetingMinutes).toHaveBeenCalledExactlyOnceWith(meeting_date);
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    'CSELECTED',
    [
      '<!channel> *DND 정기회의 안내*',
      '',
      '*일시*  2026년 12월 9일 (수) 오후 9시 (한국 시간)',
      '회의는 운영진 디스코드 채널에서 진행합니다.',
      `*회의록*  <${page}|Notion 회의록 열기>`,
      '',
      '공유하거나 논의할 내용은 회의 전에 회의록의 *안건*에 적어 주세요.',
    ].join('\n'),
  );
  expect(finishRegularMeeting).toHaveBeenLastCalledWith({
    day: meeting_date,
    expected: 'publishing',
    outcome: 'sent',
    pageUrl: page,
    messageTs: '1796745600.000001',
  });
});

it('leaves an uncertain announcement for review without repeating the remote write', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, state: 'publishing' });
  vi.mocked(createMeetingMinutes).mockResolvedValueOnce(page);
  vi.mocked(postSlackMessage).mockRejectedValueOnce(new Error('timed out'));

  expect(await runRegularMeeting()).toBe('needs_review');
  expect(postSlackMessage).toHaveBeenCalledOnce();
  expect(finishRegularMeeting).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'needs_review' }));
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith('CSELECTED', expect.stringContaining(page));
});

it('creates and records the Wednesday minutes even when Slack channel validation fails', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, state: 'publishing' });
  vi.mocked(createMeetingMinutes).mockResolvedValueOnce(page);
  vi.mocked(requireNoticeChannel).mockRejectedValueOnce(new Error('unavailable'));

  expect(await runRegularMeeting(meeting_date)).toBe('needs_review');
  expect(createMeetingMinutes).toHaveBeenCalledExactlyOnceWith(meeting_date);
  expect(finishRegularMeeting).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      outcome: 'publishing',
      pageUrl: page,
    }),
  );
  expect(postSlackMessage).not.toHaveBeenCalled();
});

it('uses the changed weekday in the confirmation DM', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, meeting_date: '2026-12-11', state: 'requesting' });
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1796745600.000001');

  expect(await runRegularMeeting()).toBe('requested');
  expect(postSlackMessage).toHaveBeenCalledWith(
    'UMEMBER',
    expect.objectContaining({ text: expect.stringContaining('2026년 12월 11일 (금) 오후 9시') }),
  );
});

it('posts the claimed reminder with the existing Notion link and records its own Slack receipt', async () => {
  vi.mocked(claimRegularMeetingReminder).mockResolvedValueOnce({
    meeting_date,
    channel_id: 'CREMINDERS',
    meeting_time: '20:30',
    notion_url: page,
  });
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1796780000.000001');

  expect(await runRegularMeetingReminder()).toBe('sent');
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith(
    'CREMINDERS',
    [
      '<!channel> *오늘 DND 정기회의가 있습니다*',
      '*일시*  오늘 오후 8시 30분 (한국 시간)',
      '회의는 운영진 디스코드 채널에서 진행합니다.',
      `*회의록*  <${page}|Notion 회의록 열기>`,
    ].join('\n'),
  );
  expect(createMeetingMinutes).not.toHaveBeenCalled();
  expect(finishRegularMeetingReminder).toHaveBeenLastCalledWith(meeting_date, '1796780000.000001');
});
