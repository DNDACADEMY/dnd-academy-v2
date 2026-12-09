import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { cohorts } from './admin';

export const standaloneSlackNotices = pgTable('standalone_slack_notices', {
  id: uuid('id').primaryKey(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  channelId: text('channel_id').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  revision: integer('revision').notNull().default(1),
  state: text('state').notNull().default('draft'),
  slackTs: text('slack_ts'),
  sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true, mode: 'string' }),
  slackScheduledId: text('slack_scheduled_id'),
  deliveryRef: uuid('delivery_ref'),
  deliveryCheckedAt: timestamp('delivery_checked_at', { withTimezone: true, mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const slackAdmissionsDeliveries = pgTable('slack_admissions_deliveries', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  event: text('event').notNull(),
  eventAt: timestamp('event_at', { withTimezone: true, mode: 'string' }).notNull(),
  startsToday: boolean('starts_today').notNull().default(false),
  snapshotHour: timestamp('snapshot_hour', { withTimezone: true, mode: 'string' }),
  baselineHour: timestamp('baseline_hour', { withTimezone: true, mode: 'string' }),
  channelId: text('channel_id'),
  state: text('state').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  availableAt: timestamp('available_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  attemptId: uuid('attempt_id'),
  slackTs: text('slack_ts'),
  errorCode: text('error_code'),
  scheduleRevision: bigint('schedule_revision', { mode: 'number' }).notNull().default(0),
});

export const slackAdmissionsTestLimits = pgTable('slack_admissions_test_limits', {
  actor: uuid('actor').primaryKey(),
  nextAt: timestamp('next_at', { withTimezone: true, mode: 'string' }).notNull(),
});
