import { bigint, boolean, date, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

import { admissionEvents, cohorts } from './admin';

export const applicationPositionEnum = pgEnum('application_position', [
  'FRONTEND',
  'BACKEND',
  'ANDROID',
  'IOS',
  'DESIGNER',
]);
export const applicationStatusEnum = pgEnum('application_status', ['NONE', 'PASSED', 'FAILED', 'WAITLISTED']);

export const applications = pgTable('applications', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  position: applicationPositionEnum('position').notNull(),
  nameCiphertext: text('name_ciphertext').notNull(),
  emailCiphertext: text('email_ciphertext').notNull(),
  nameHmac: text('name_hmac').notNull(),
  emailHmac: text('email_hmac').notNull(),
});

export const applicationResults = pgTable(
  'application_results',
  {
    eventId: bigint('event_id', { mode: 'number' })
      .notNull()
      .references(() => admissionEvents.id),
    applicationId: bigint('application_id', { mode: 'number' })
      .notNull()
      .references(() => applications.id),
    cohortId: bigint('cohort_id', { mode: 'number' })
      .notNull()
      .references(() => cohorts.id),
    status: applicationStatusEnum('status').notNull(),
    waitlistRank: integer('waitlist_rank'),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.applicationId] })],
);

export const admissionOnboardingSettings = pgTable('admission_onboarding_settings', {
  cohortId: bigint('cohort_id', { mode: 'number' })
    .primaryKey()
    .references(() => cohorts.id),
  slackInviteUrl: text('slack_invite_url').notNull().default(''),
  initialPassSubject: text('initial_pass_subject').notNull().default(''),
  initialPassBody: text('initial_pass_body').notNull().default(''),
  waitlistNoticeSubject: text('waitlist_notice_subject').notNull().default(''),
  waitlistNoticeBody: text('waitlist_notice_body').notNull().default(''),
  waitlistPromotedSubject: text('waitlist_promoted_subject').notNull().default(''),
  waitlistPromotedBody: text('waitlist_promoted_body').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const admissionOnboardingMembers = pgTable('admission_onboarding_members', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  applicationId: bigint('application_id', { mode: 'number' }).references(() => applications.id, {
    onDelete: 'set null',
  }),
  position: applicationPositionEnum('position').notNull(),
  nameCiphertext: text('name_ciphertext').notNull(),
  emailCiphertext: text('email_ciphertext').notNull(),
  nameHmac: text('name_hmac').notNull(),
  emailHmac: text('email_hmac').notNull(),
  stage: text('stage').notNull(),
  entrySource: text('entry_source').notNull(),
  waitlistRank: integer('waitlist_rank'),
  slackStatus: text('slack_status').notNull().default('PENDING'),
  slackUserId: text('slack_user_id'),
  slackManualOverride: boolean('slack_manual_override').notNull().default(false),
  otStatus: text('ot_status').notNull().default('PENDING'),
  memo: text('memo').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const admissionOnboardingEmailLogs = pgTable('admission_onboarding_email_logs', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  memberId: bigint('member_id', { mode: 'number' })
    .notNull()
    .references(() => admissionOnboardingMembers.id, { onDelete: 'cascade' }),
  templateKind: text('template_kind').notNull(),
  status: text('status').notNull(),
  providerMessageId: text('provider_message_id'),
  errorMessage: text('error_message'),
  sentBy: text('sent_by').notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const admissionOnboardingAttendanceSessions = pgTable('admission_onboarding_attendance_sessions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  sessionDate: date('session_date', { mode: 'string' }).notNull(),
  title: text('title').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const admissionOnboardingAttendanceRecords = pgTable(
  'admission_onboarding_attendance_records',
  {
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => admissionOnboardingAttendanceSessions.id, { onDelete: 'cascade' }),
    memberId: bigint('member_id', { mode: 'number' })
      .notNull()
      .references(() => admissionOnboardingMembers.id, { onDelete: 'cascade' }),
    checkedInAt: timestamp('checked_in_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    checkedBy: text('checked_by').notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.memberId] })],
);

export const admissionRateLimits = pgTable(
  'admission_rate_limits',
  {
    bucket: timestamp('bucket', { withTimezone: true, mode: 'string' }).notNull(),
    visitor: text('visitor').notNull(),
    hits: integer('hits').notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.bucket, table.visitor] })],
);

export const admissionApplicationCountSnapshots = pgTable(
  'admission_application_count_snapshots',
  {
    cohortId: bigint('cohort_id', { mode: 'number' })
      .notNull()
      .references(() => cohorts.id),
    hourAt: timestamp('hour_at', { withTimezone: true, mode: 'string' }).notNull(),
    origin: text('origin').notNull().default('scheduled'),
    designerCount: integer('designer_count'),
    designerReadAt: timestamp('designer_read_at', { withTimezone: true, mode: 'string' }),
    developerReadAt: timestamp('developer_read_at', { withTimezone: true, mode: 'string' }),
    backendCount: integer('backend_count'),
    frontendCount: integer('frontend_count'),
    androidCount: integer('android_count'),
    iosCount: integer('ios_count'),
    reactNativeCount: integer('react_native_count'),
    flutterCount: integer('flutter_count'),
    unclassifiedCount: integer('unclassified_count'),
  },
  (table) => [primaryKey({ columns: [table.cohortId, table.hourAt] })],
);

export const organizerApplicationSync = pgTable('organizer_application_sync', {
  sourceKey: text('source_key').primaryKey(),
  attemptedSlot: timestamp('attempted_slot', { withTimezone: true, mode: 'string' }).notNull(),
  attemptedAt: timestamp('attempted_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  successfulSlot: timestamp('successful_slot', { withTimezone: true, mode: 'string' }),
  syncedAt: timestamp('synced_at', { withTimezone: true, mode: 'string' }),
  visibleAfter: timestamp('visible_after', { withTimezone: true, mode: 'string' }).notNull(),
});

export const organizerApplicationSnapshot = pgTable(
  'organizer_application_snapshot',
  {
    sourceKey: text('source_key')
      .notNull()
      .references(() => organizerApplicationSync.sourceKey, { onDelete: 'cascade' }),
    sourceRow: integer('source_row').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'string' }).notNull(),
    nameCiphertext: text('name_ciphertext'),
    position: text('position'),
  },
  (table) => [primaryKey({ columns: [table.sourceKey, table.sourceRow] })],
);
