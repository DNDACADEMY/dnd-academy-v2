import { sql } from 'drizzle-orm';
import { bigint, boolean, integer, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { cohorts, revisionStateEnum } from './admin';
import { mediaAssetsTable } from './media';

export const contentKindEnum = pgEnum('content_kind', ['project', 'organizer', 'review']);
export const organizerActivityStatusEnum = pgEnum('organizer_activity_status', ['active', 'former']);

export const skills = pgTable('skills', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  label: text('label').notNull().unique(),
});

export const projects = pgTable('projects', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
});

export const organizers = pgTable('organizers', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
});

export const reviews = pgTable('reviews', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
});

export const projectRevisionsFull = pgTable('project_revisions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  parentId: integer('parent_id')
    .notNull()
    .references(() => projects.id),
  version: integer('version').notNull(),
  editNumber: integer('edit_number').notNull().default(1),
  editor: uuid('editor'),
  state: revisionStateEnum('state').notNull(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  cohortId: bigint('cohort_id', { mode: 'number' })
    .notNull()
    .references(() => cohorts.id),
  thumbnailId: uuid('thumbnail_id').references(() => mediaAssetsTable.id),
  pdfId: uuid('pdf_id').references(() => mediaAssetsTable.id),
  legacyThumbnail: text('legacy_thumbnail'),
  legacyPdf: text('legacy_pdf'),
});

export const organizerRevisions = pgTable('organizer_revisions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  parentId: integer('parent_id')
    .notNull()
    .references(() => organizers.id),
  version: integer('version').notNull(),
  editNumber: integer('edit_number').notNull().default(1),
  editor: uuid('editor'),
  state: revisionStateEnum('state').notNull(),
  name: text('name').notNull(),
  author: text('author').notNull(),
  position: text('position').notNull(),
  introduction: text('introduction').notNull(),
  mbti: text('mbti'),
  emoji: text('emoji'),
  isArchived: boolean('is_archived').notNull().default(false),
  activityStatus: organizerActivityStatusEnum('activity_status')
    .notNull()
    .generatedAlwaysAs(
      sql`case when is_archived then 'former'::public.organizer_activity_status else 'active'::public.organizer_activity_status end`,
    ),
  thumbnailId: uuid('thumbnail_id').references(() => mediaAssetsTable.id),
  legacyThumbnail: text('legacy_thumbnail'),
});

export const reviewRevisions = pgTable('review_revisions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  parentId: integer('parent_id')
    .notNull()
    .references(() => reviews.id),
  version: integer('version').notNull(),
  editNumber: integer('edit_number').notNull().default(1),
  editor: uuid('editor'),
  state: revisionStateEnum('state').notNull(),
  name: text('name').notNull(),
  position: text('position').notNull(),
  body: text('body').notNull(),
  cohortId: bigint('cohort_id', { mode: 'number' }).references(() => cohorts.id),
  projectId: integer('project_id').references(() => projects.id),
  originalProjectName: text('original_project_name').notNull().default(''),
});

export const projectRevisionImages = pgTable(
  'project_revision_images',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => projectRevisionsFull.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    mediaId: uuid('media_id').references(() => mediaAssetsTable.id),
    legacyUrl: text('legacy_url'),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const organizerRevisionDetails = pgTable(
  'organizer_revision_details',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => organizerRevisions.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    ordinal: integer('ordinal').notNull(),
    body: text('body').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.kind, table.ordinal] })],
);

export const projectRevisionLinks = pgTable(
  'project_revision_links',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => projectRevisionsFull.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const organizerRevisionLinks = pgTable(
  'organizer_revision_links',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => organizerRevisions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const reviewRevisionLinks = pgTable(
  'review_revision_links',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => reviewRevisions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const projectRevisionSkills = pgTable(
  'project_revision_skills',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => projectRevisionsFull.id, { onDelete: 'cascade' }),
    skillId: bigint('skill_id', { mode: 'number' })
      .notNull()
      .references(() => skills.id),
    ordinal: integer('ordinal').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.skillId] })],
);

export const organizerRevisionSkills = pgTable(
  'organizer_revision_skills',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => organizerRevisions.id, { onDelete: 'cascade' }),
    skillId: bigint('skill_id', { mode: 'number' })
      .notNull()
      .references(() => skills.id),
    ordinal: integer('ordinal').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.skillId] })],
);
