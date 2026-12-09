import {
  bigint,
  boolean,
  date,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const revisionStateEnum = pgEnum('revision_state', ['draft', 'published', 'archived']);

export const cohorts = pgTable('cohorts', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  ordinal: integer('ordinal').notNull().unique(),
});

export const admissionEvents = pgTable('admission_events', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true, mode: 'string' }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true, mode: 'string' }),
  ready: boolean('ready').notNull().default(false),
  isCurrent: boolean('is_current').notNull().default(false),
});

export const recruitmentControls = pgTable('recruitment_controls', {
  cohortId: bigint('cohort_id', { mode: 'number' })
    .primaryKey()
    .references(() => cohorts.id),
  singleton: boolean('singleton').notNull().default(false),
  version: integer('version').notNull().default(1),
  applicationMode: text('application_mode').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true, mode: 'string' }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true, mode: 'string' }).notNull(),
  developerUrl: text('developer_url'),
  designerUrl: text('designer_url'),
  notificationUrl: text('notification_url').notNull(),
  passboardMode: text('passboard_mode').notNull(),
});

export const cohortWeekPeriods = pgTable(
  'cohort_week_periods',
  {
    cohortId: bigint('cohort_id', { mode: 'number' })
      .notNull()
      .references(() => cohorts.id),
    week: smallint('week').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.cohortId, table.week] })],
);

export const weeklySlackNotices = pgTable(
  'weekly_slack_notices',
  {
    cohortId: bigint('cohort_id', { mode: 'number' })
      .notNull()
      .references(() => cohorts.id),
    week: smallint('week').notNull(),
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
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.cohortId, table.week] })],
);

export const slackAdmissionsSettings = pgTable('slack_admissions_settings', {
  rule: text('rule').primaryKey(),
  channelId: text('channel_id').notNull(),
  enabled: boolean('enabled').notNull(),
  sendAt: time('send_at'),
});

export const projectRevisions = pgTable('project_revisions', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  parentId: integer('parent_id').notNull(),
  state: revisionStateEnum('state').notNull(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
});

export const homeState = pgTable('home_state', {
  singleton: boolean('singleton').primaryKey().default(true),
  draftId: bigint('draft_id', { mode: 'number' }).notNull(),
  publishedId: bigint('published_id', { mode: 'number' }).notNull(),
});
