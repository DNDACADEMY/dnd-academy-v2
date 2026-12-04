import { z } from 'zod';

import type { SlackChannel } from './slack-admissions-contract';

export const SLACK_CANCEL_BUFFER_MS = 5 * 60_000;

const noticeRevision = z.object({
  cohortId: z.number().int().positive().safe(),
  revision: z.number().int().min(0).max(2_147_483_646),
});

function noticeActions<T extends z.ZodRawShape>(key: z.ZodObject<T>) {
  return z.discriminatedUnion('action', [
    key.extend({
      action: z.literal('save'),
      channelId: z.string().regex(/^[CG][A-Z0-9]{2,49}$/),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(2800),
    }),
    key.extend({ action: z.literal('send') }),
    key.extend({
      action: z.literal('schedule'),
      scheduledLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    }),
    key.extend({ action: z.literal('cancel') }),
  ]);
}

export const weeklyNoticeRequest = noticeActions(noticeRevision.extend({ week: z.number().int().min(1).max(52) }));
export const standaloneNoticeKey = z.object({ cohortId: z.number().int().positive().safe(), noticeId: z.uuid() });
export const standaloneNoticeRequest = noticeActions(noticeRevision.extend(standaloneNoticeKey.shape));

const period = z.object({
  week: z.number().int().min(1).max(52),
  starts_on: z.iso.date(),
  ends_on: z.iso.date(),
});

export const weeklyPeriodsRequest = z.object({
  action: z.literal('save-periods'),
  cohortId: z.number().int().positive(),
  expected: z.array(period).max(52),
  periods: z.array(period).min(1).max(52),
});

export type WeeklyPeriod = z.infer<typeof period>;

export function noticeTimeInSeoul(local: string) {
  const parsed = z.iso.datetime({ offset: true }).safeParse(`${local}:00+09:00`);
  return parsed.success ? Date.parse(parsed.data) : NaN;
}

export type WeeklyNoticeRequest = z.infer<typeof weeklyNoticeRequest>;
export type StandaloneNoticeRequest = z.infer<typeof standaloneNoticeRequest>;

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
};

export type WeeklyNoticeWorkspace = {
  cohorts: { id: number; ordinal: number }[];
  notices: WeeklyNotice[];
  periods: WeeklyPeriod[];
  channels: SlackChannel[] | null;
};

export function formatWeeklyNotice(
  ordinal: number,
  week: number | undefined,
  title: string,
  body: string,
  period?: WeeklyPeriod,
  plainText = false,
) {
  const safe = (value: string) =>
    plainText ? value : value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const dates = period ? `\n활동 기간 ${period.starts_on} ~ ${period.ends_on} (KST)` : '';
  const label = week === undefined ? '별도 공지' : `${week}주차 공지`;
  return `DND ${ordinal}기 · ${label}${dates}\n${safe(title)}\n\n${safe(body)}`;
}
