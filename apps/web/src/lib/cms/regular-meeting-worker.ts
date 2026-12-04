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
      const text = `${day} (수) 오후 9시 정기회의를 진행할까요? 진행을 누르면 회의록을 만들고 지정 채널에 공지합니다. 화요일 자정(수요일 오전 0시)까지 응답이 없으면 건너뜁니다.`;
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
      `DND 정기회의 · ${day} (수) 오후 9시 (KST)\n회의록: <${pageUrl}|Notion 회의록>\n공유할 안건은 회의록에 적어 주세요.`,
    );
    await finish('sent', pageUrl, ts);
    return 'sent';
  } catch {
    // A remote write may already have succeeded. Leave the row for operator review.
    await finish('needs_review');
    return 'needs_review';
  }
}
