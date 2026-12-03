import { z } from 'zod';

import type { SlackChannel } from './slack-admissions-contract';

const noticeKey = z.object({
  cohortId: z.number().int().positive(),
  week: z.number().int().min(1).max(52),
  revision: z.number().int().min(0).max(2_147_483_646),
});

export const weeklyNoticeRequest = z.discriminatedUnion('action', [
  noticeKey.extend({
    action: z.literal('save'),
    channelId: z.string().regex(/^[CG][A-Z0-9]{2,49}$/),
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2800),
  }),
  noticeKey.extend({ action: z.literal('send') }),
]);

export type WeeklyNoticeRequest = z.infer<typeof weeklyNoticeRequest>;

export type WeeklyNotice = {
  cohort_id: number;
  week: number;
  channel_id: string;
  title: string;
  body: string;
  revision: number;
  state: 'draft' | 'sending' | 'sent' | 'failed' | 'unknown';
  slack_ts: string | null;
  sent_at: string | null;
};

export type WeeklyNoticeWorkspace = {
  cohorts: { id: number; ordinal: number }[];
  notices: WeeklyNotice[];
  channels: SlackChannel[] | null;
};

export function formatWeeklyNotice(ordinal: number, week: number, title: string, body: string) {
  const safe = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `DND ${ordinal}기 · ${week}주차 공지\n${safe(title)}\n\n${safe(body)}`;
}
