import { z } from 'zod';

import type { SlackMeetingMember } from './regular-meeting-contract';
import { slackChannelId, type SlackChannel } from './slack-channel-contract';

export const SLACK_CANCEL_BUFFER_MS = 5 * 60_000;

const cohortId = z.number().int().positive().safe();
const week = z.number().int().min(0).max(52);
const revision = z.number().int().min(0).max(2_147_483_646);

function noticeActions<T extends z.ZodRawShape>(key: z.ZodObject<T>) {
  return z.discriminatedUnion('action', [
    key.extend({
      action: z.literal('save'),
      channelId: slackChannelId,
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(2800),
    }),
    key.extend({ action: z.literal('send') }),
    key.extend({
      action: z.literal('update-sent'),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(2800),
    }),
    key.extend({
      action: z.literal('resend'),
      channelId: slackChannelId,
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(2800),
    }),
    key.extend({
      action: z.literal('schedule'),
      scheduledLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    }),
    key.extend({ action: z.literal('cancel') }),
  ]);
}

export const weeklyNoticeKey = z.object({ cohortId, week });
export const standaloneNoticeKey = z.object({ cohortId, noticeId: z.uuid() });
export const weeklyNoticeRequest = noticeActions(weeklyNoticeKey.extend({ revision }));
export const standaloneNoticeRequest = noticeActions(standaloneNoticeKey.extend({ revision }));

export type SlackNoticeTarget = z.infer<typeof weeklyNoticeKey> | z.infer<typeof standaloneNoticeKey>;

const period = z.object({
  week,
  starts_on: z.iso.date(),
  ends_on: z.iso.date(),
});

export const weeklyPeriodsRequest = z.object({
  action: z.literal('save-periods'),
  cohortId: z.number().int().positive(),
  expected: z.array(period).max(53),
  periods: z.array(period).min(1).max(53),
});

export type WeeklyPeriod = z.infer<typeof period>;

export function noticeTimeInSeoul(local: string) {
  const parsed = z.iso.datetime({ offset: true }).safeParse(`${local}:00+09:00`);
  return parsed.success ? Date.parse(parsed.data) : NaN;
}

export type WeeklyNoticeRequest = z.infer<typeof weeklyNoticeRequest>;
export type StandaloneNoticeRequest = z.infer<typeof standaloneNoticeRequest>;

export type NoticeDeliveryAction = 'send' | 'schedule' | 'cancel' | 'resend';
export type NoticeDeliveryOutcome =
  | { outcome: 'sent' | 'scheduled'; slackId: string }
  | { outcome: 'draft' | 'failed' | 'scheduled' | 'unknown'; slackId: null };

export const SLACK_RECEIPT_CHECK_WINDOW_MS = 24 * 60 * 60 * 1000;

export type SlackNotice = {
  cohort_id: number;
  channel_id: string;
  title: string;
  body: string;
  revision: number;
  state: 'draft' | 'sending' | 'sent' | 'failed' | 'unknown' | 'scheduling' | 'scheduled' | 'cancelling';
  slack_ts: string | null;
  sent_at: string | null;
  scheduled_at: string | null;
  slack_scheduled_id: string | null;
  delivery_ref?: string | null;
};

export type WeeklyNotice = SlackNotice & { week: number };
export type StandaloneNotice = SlackNotice & { id: string; created_at: string };
export type StandaloneNoticeWorkspace = {
  cohort: { id: number; ordinal: number };
  notices: StandaloneNotice[];
  channels: SlackChannel[] | null;
  members?: SlackMeetingMember[] | null;
};

export type WeeklyNoticeWorkspace = {
  cohorts: { id: number; ordinal: number }[];
  notices: WeeklyNotice[];
  periods: WeeklyPeriod[];
  channels: SlackChannel[] | null;
  members?: SlackMeetingMember[] | null;
};

const WORD_CHAR = /[\p{L}\p{N}]/u;
const ZERO_WIDTH_SPACE = '\u200B';

function formatSlackBoldSegment(segment: string) {
  return segment.replace(
    /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*|\*([^\s\n*](?:[^\n*]*?[^\s\n*])?)\*/g,
    (match, doubleInner: string | undefined, singleInner: string | undefined, offset: number, full: string) => {
      const inner = (doubleInner ?? singleInner ?? '').trim();
      if (!inner) return match;
      const prevChar = offset > 0 ? full[offset - 1] : '';
      const nextChar = offset + match.length < full.length ? full[offset + match.length] : '';
      const prefix = prevChar && WORD_CHAR.test(prevChar) ? ZERO_WIDTH_SPACE : '';
      const suffix = nextChar && WORD_CHAR.test(nextChar) ? ZERO_WIDTH_SPACE : '';
      return `${prefix}*${inner}*${suffix}`;
    },
  );
}

function normalizeSlackBold(value: string) {
  return value
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, index) => (index % 2 === 1 ? part : formatSlackBoldSegment(part)))
    .join('');
}

export function escapeSlackNoticeMrkdwn(value: string) {
  const escaped = value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/&lt;(@[UW][A-Z0-9]{8,20}|!channel|!here)&gt;/g, '<$1>')
    .replace(/(^|[\s([{"'•-])@(channel|here)(?=$|[\s.,!?:;)\]}"'])/g, '$1<!$2>')
    .replace(/^&gt;&gt;&gt; /gm, '>>> ')
    .replace(/^&gt; /gm, '> ');
  return normalizeSlackBold(escaped);
}

export function formatSlackNotice(
  _ordinal: number,
  _week: number | undefined,
  title: string,
  body: string,
  _period?: WeeklyPeriod,
  plainText = false,
) {
  const safe = (value: string) => (plainText ? value : escapeSlackNoticeMrkdwn(value));
  const formattedTitle = safe(title.trim());
  const formattedBody = safe(body);
  return formattedTitle ? `${formattedTitle}\n\n${formattedBody}` : formattedBody;
}
