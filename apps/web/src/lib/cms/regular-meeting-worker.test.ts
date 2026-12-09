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

it('확인 DM만 발송하고 Notion 페이지 생성이나 채널 공지는 하지 않는다', async () => {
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

it('승인 후에만 페이지를 게시하고 공지 영수증을 저장한다', async () => {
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

it('불확실한 공지는 원격 쓰기를 재시도하지 않고 검토 대기 상태로 남긴다', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, state: 'publishing' });
  vi.mocked(createMeetingMinutes).mockResolvedValueOnce(page);
  vi.mocked(postSlackMessage).mockRejectedValueOnce(new Error('timed out'));

  expect(await runRegularMeeting()).toBe('needs_review');
  expect(postSlackMessage).toHaveBeenCalledOnce();
  expect(finishRegularMeeting).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'needs_review' }));
  expect(postSlackMessage).toHaveBeenCalledExactlyOnceWith('CSELECTED', expect.stringContaining(page));
});

it('Slack 채널 검증이 실패해도 수요일 회의록을 생성하고 기록한다', async () => {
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

it('확인 DM에 변경된 요일을 반영한다', async () => {
  vi.mocked(claimRegularMeeting).mockResolvedValueOnce({ ...claim, meeting_date: '2026-12-11', state: 'requesting' });
  vi.mocked(postSlackMessage).mockResolvedValueOnce('1796745600.000001');

  expect(await runRegularMeeting()).toBe('requested');
  expect(postSlackMessage).toHaveBeenCalledWith(
    'UMEMBER',
    expect.objectContaining({ text: expect.stringContaining('2026년 12월 11일 (금) 오후 9시') }),
  );
});

it('선점한 리마인더를 기존 Notion 링크와 함께 게시하고 별도의 Slack 영수증을 기록한다', async () => {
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
