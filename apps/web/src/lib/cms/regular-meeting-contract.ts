import { z } from 'zod';

import { slackChannelId, type SlackChannel } from './slack-channel-contract';

export const slackMemberId = z
  .string()
  .trim()
  .regex(/^[UW][A-Z0-9]{2,49}$/);
export const regularMeetingSettings = z.object({
  revision: z.number().int().nonnegative().max(2_147_483_647),
  enabled: z.boolean(),
  approver_id: slackMemberId,
  channel_id: slackChannelId,
  next_meeting_date: z.iso.date().nullable().optional(),
  reminder_channel_id: slackChannelId.nullable().optional(),
});

export const meetingActions = {
  confirm: 'regular_meeting_confirm',
  skip: 'regular_meeting_skip',
  reschedule: 'regular_meeting_reschedule',
} as const;

export const meetingRescheduleModal = {
  callback: 'regular_meeting_reschedule_submit',
  dateBlock: 'meeting_date',
  timeBlock: 'meeting_time',
  input: 'value',
} as const;

export function formatMeetingTime(time = '21:00') {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}시${minute ? ` ${minute}분` : ''}`;
}

export const meetingLabels = {
  queued: '확인 요청 준비 중',
  requesting: '확인 요청 발송 중',
  awaiting: '담당자 응답 대기',
  approved: '진행 확정',
  skipped: '담당자 휴회',
  expired: '미응답 자동 휴회',
  disabled: '자동화 중지',
  publishing: '회의록 생성 및 공지 중',
  sent: '공지 완료',
  needs_review: '발송 결과 확인 필요',
} as const;

export type MeetingSettings = z.infer<typeof regularMeetingSettings>;
export type MeetingWorkspace = {
  settings: MeetingSettings | null;
  meetings: {
    meeting_date: string;
    meeting_time?: string;
    state: keyof typeof meetingLabels;
    channel_id: string;
    notion_url: string | null;
    slack_ts: string | null;
    reminder_state?: 'sending' | 'sent' | 'needs_review' | null;
  }[];
};
export type SlackMeetingMember = { id: string; name: string; handle: string; realName: string };
export type MeetingPanelData = MeetingWorkspace & {
  channels: SlackChannel[] | null;
  members: SlackMeetingMember[] | null;
  configured: boolean;
};
