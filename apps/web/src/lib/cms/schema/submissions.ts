import { bigint, boolean, integer, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { cohorts } from './admin';
import { contentKindEnum, organizers, projects, reviews } from './content';
import { mediaAssetsTable } from './media';

export const submissionTeams = pgTable('submission_teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  number: integer('number').notNull(),
  projectId: integer('project_id')
    .unique()
    .references(() => projects.id),
});

export const submissionTeamMembers = pgTable('submission_team_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id')
    .notNull()
    .references(() => submissionTeams.id),
  name: text('name').notNull(),
  position: text('position').notNull(),
});

export const contentSubmissionLinks = pgTable('content_submission_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull().unique(),
  issuedBy: uuid('issued_by'),
  kind: contentKindEnum('kind').notNull(),
  teamId: uuid('team_id').references(() => submissionTeams.id),
  memberId: uuid('member_id').references(() => submissionTeamMembers.id),
  projectId: integer('project_id').references(() => projects.id),
  reviewId: integer('review_id').references(() => reviews.id),
  organizerId: integer('organizer_id').references(() => organizers.id),
  organizerPosition: text('organizer_position'),
  organizerArchived: boolean('organizer_archived'),
  label: text('label').notNull(),
  baseRevisionId: bigint('base_revision_id', { mode: 'number' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'string' }),
});

export const contentSubmissionDrafts = pgTable('content_submission_drafts', {
  linkId: uuid('link_id')
    .primaryKey()
    .references(() => contentSubmissionLinks.id),
  version: integer('version').notNull().default(0),
  name: text('name').notNull().default(''),
  title: text('title').notNull().default(''),
  description: text('description').notNull().default(''),
  thumbnailId: uuid('thumbnail_id').references(() => mediaAssetsTable.id),
  pdfId: uuid('pdf_id').references(() => mediaAssetsTable.id),
  savedAt: timestamp('saved_at', { withTimezone: true, mode: 'string' }),
});

export const contentSubmissionReferences = pgTable(
  'content_submission_references',
  {
    linkId: uuid('link_id')
      .notNull()
      .references(() => contentSubmissionDrafts.linkId),
    ordinal: integer('ordinal').notNull(),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
  },
  (table) => [primaryKey({ columns: [table.linkId, table.ordinal] })],
);

export const contentSubmissionSkills = pgTable(
  'content_submission_skills',
  {
    linkId: uuid('link_id')
      .notNull()
      .references(() => contentSubmissionDrafts.linkId),
    ordinal: integer('ordinal').notNull(),
    label: text('label').notNull(),
  },
  (table) => [primaryKey({ columns: [table.linkId, table.ordinal] })],
);

export const contentSubmissionImages = pgTable(
  'content_submission_images',
  {
    linkId: uuid('link_id')
      .notNull()
      .references(() => contentSubmissionDrafts.linkId),
    ordinal: integer('ordinal').notNull(),
    mediaId: uuid('media_id').references(() => mediaAssetsTable.id),
    legacyUrl: text('legacy_url'),
  },
  (table) => [primaryKey({ columns: [table.linkId, table.ordinal] })],
);

export const contentSubmissionDecisions = pgTable('content_submission_decisions', {
  linkId: uuid('link_id')
    .primaryKey()
    .references(() => contentSubmissionLinks.id),
  actor: uuid('actor'),
  approved: boolean('approved').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  contentId: integer('content_id'),
});

export const contentSubmissionSessions = pgTable('content_submission_sessions', {
  sessionHash: text('session_hash').primaryKey(),
  linkId: uuid('link_id')
    .notNull()
    .references(() => contentSubmissionLinks.id),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
});

export const contentSubmissionOrganizerProfiles = pgTable('content_submission_organizer_profiles', {
  linkId: uuid('link_id')
    .primaryKey()
    .references(() => contentSubmissionDrafts.linkId, { onDelete: 'cascade' }),
  mbti: text('mbti').notNull(),
});

export const contentSubmissionOrganizerDetails = pgTable(
  'content_submission_organizer_details',
  {
    linkId: uuid('link_id')
      .notNull()
      .references(() => contentSubmissionOrganizerProfiles.linkId, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    ordinal: integer('ordinal').notNull(),
    body: text('body').notNull(),
  },
  (table) => [primaryKey({ columns: [table.linkId, table.kind, table.ordinal] })],
);

export const submissionPublicationJobs = pgTable('submission_publication_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actor: uuid('actor').notNull(),
  fingerprint: text('fingerprint').notNull(),
  state: text('state').notNull().default('queued'),
  claim: uuid('claim'),
  leaseUntil: timestamp('lease_until', { withTimezone: true, mode: 'string' }),
  attempts: smallint('attempts').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const submissionPublicationLinks = pgTable(
  'submission_publication_links',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => submissionPublicationJobs.id, { onDelete: 'cascade' }),
    linkId: uuid('link_id')
      .notNull()
      .references(() => contentSubmissionLinks.id),
  },
  (table) => [primaryKey({ columns: [table.jobId, table.linkId] })],
);

export const submissionPublicationAssets = pgTable(
  'submission_publication_assets',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => submissionPublicationJobs.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => mediaAssetsTable.id),
    publicId: uuid('public_id')
      .notNull()
      .references(() => mediaAssetsTable.id),
  },
  (table) => [primaryKey({ columns: [table.jobId, table.sourceId] })],
);
