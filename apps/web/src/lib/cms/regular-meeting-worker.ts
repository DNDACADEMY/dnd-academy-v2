import 'server-only';
import { createMeetingMinutes, notionMeetingsConfigured } from './meeting-notion';
import { meetingActions } from './regular-meeting-contract';
import { postSlackMessage, slackBotConfigured } from './slack-bot';
import { requireNoticeChannel } from './slack-notice-delivery';
import { rpc } from './supabase';

type MeetingClaim = {
  meeting_date: string;
  state: 'requesting' | 'publishing';
  approver_id: string;
  channel_id: string;
};

function formatMeetingDate(day: string) {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date(`${day}T00:00:00Z`).getUTCDay()];
  return `${year}년 ${month}월 ${dayOfMonth}일 (${weekday})`;
}

export function regularMeetingsConfigured() {
  return Boolean(
    notionMeetingsConfigured() &&
    slackBotConfigured() &&
    process.env.DND_MEETING_SLACK_SIGNING_SECRET &&
    process.env.DND_MEETING_WORKER_SECRET &&
    process.env.DND_MEETING_SLACK_TEAM_ID,
  );
}

export async function runRegularMeeting(selectedDay?: string) {
  const claim = await rpc<MeetingClaim | null>(
    'claim_regular_meeting',
    selectedDay ? { selected_day: selectedDay } : undefined,
  );
  if (!claim) return 'idle';
  const { meeting_date: day, state, channel_id: channel, approver_id: approver } = claim;
  const finish = (outcome: string, pageUrl?: string, slackTs?: string) =>
    rpc('finish_regular_meeting', { day, expected: state, outcome, page_url: pageUrl, message_ts: slackTs });

  try {
    if (state === 'requesting') {
      const text = `${formatMeetingDate(day)} 오후 9시 정기회의를 진행할까요? 진행을 누르면 회의록을 만들고 지정 채널에 공지합니다. 화요일 자정(수요일 오전 0시)까지 응답이 없으면 건너뜁니다.`;
      await postSlackMessage(approver, {
        text,
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text } },
          {
            type: 'actions',
            elements: [
              {
                type: 'button',
                text: { type: 'plain_text', text: '진행' },
                style: 'primary',
                action_id: meetingActions.confirm,
                value: day,
              },
              {
                type: 'button',
                text: { type: 'plain_text', text: '휴회' },
                action_id: meetingActions.skip,
                value: day,
              },
            ],
          },
        ],
      });
      await finish('awaiting');
      return 'requested';
    }

    const pageUrl = await createMeetingMinutes(day);
    await finish('publishing', pageUrl);
    await requireNoticeChannel(channel);
    const ts = await postSlackMessage(
      channel,
      [
        '<!channel> *DND 정기회의 안내*',
        '',
        `*일시*  ${formatMeetingDate(day)} 오후 9시 (한국 시간)`,
        `*회의록*  <${pageUrl}|Notion 회의록 열기>`,
        '',
        '공유하거나 논의할 내용은 회의 전에 회의록의 *안건*에 적어 주세요.',
      ].join('\n'),
    );
    await finish('sent', pageUrl, ts);
    return 'sent';
  } catch {
    // A remote write may already have succeeded. Leave the row for operator review.
    await finish('needs_review');
    return 'needs_review';
  }
}

export async function runRegularMeetingReminder() {
  const meeting = await rpc<{ meeting_date: string; channel_id: string; notion_url: string } | null>(
    'claim_regular_meeting_reminder',
  );
  if (!meeting) return 'idle';

  const { meeting_date: day, channel_id: channel, notion_url: page } = meeting;
  let messageTs: string | undefined;
  try {
    await requireNoticeChannel(channel);
    messageTs = await postSlackMessage(
      channel,
      [
        '<!channel> *오늘 DND 정기회의가 있습니다*',
        '*일시*  오늘 오후 9시 (한국 시간)',
        `*회의록*  <${page}|Notion 회의록 열기>`,
      ].join('\n'),
    );
  } catch {
    // Avoid duplicating a Slack post if the delivery result is uncertain.
  }
  await rpc('finish_regular_meeting_reminder', messageTs ? { day, message_ts: messageTs } : { day });
  return messageTs ? 'sent' : 'needs_review';
}
