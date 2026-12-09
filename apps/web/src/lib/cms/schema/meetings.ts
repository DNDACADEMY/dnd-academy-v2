import { boolean, date, integer, pgTable, text, time, timestamp } from 'drizzle-orm/pg-core';

export const regularMeetingSettings = pgTable('regular_meeting_settings', {
  singleton: boolean('singleton').primaryKey().default(true),
  enabled: boolean('enabled').notNull(),
  approverId: text('approver_id').notNull(),
  channelId: text('channel_id').notNull(),
  nextMeetingDate: date('next_meeting_date', { mode: 'string' }),
  reminderChannelId: text('reminder_channel_id'),
  revision: integer('revision').notNull().default(1),
});

export const regularMeetings = pgTable('regular_meetings', {
  meetingDate: date('meeting_date', { mode: 'string' }).primaryKey(),
  meetingTime: time('meeting_time').notNull().default('21:00:00'),
  confirmationDate: date('confirmation_date', { mode: 'string' }).unique(),
  approverId: text('approver_id').notNull(),
  channelId: text('channel_id').notNull(),
  reminderChannelId: text('reminder_channel_id'),
  state: text('state').notNull().default('queued'),
  startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }),
  notionUrl: text('notion_url'),
  slackTs: text('slack_ts'),
  reminderState: text('reminder_state'),
  reminderStartedAt: timestamp('reminder_started_at', { withTimezone: true, mode: 'string' }),
  reminderSlackTs: text('reminder_slack_ts'),
});
