import { bigint, boolean, date, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { mediaAssetsTable } from './media';

export const homeRevisions = pgTable('home_revisions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  editor: uuid('editor'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  cumulativeApplicants: integer('cumulative_applicants').notNull(),
  totalParticipants: integer('total_participants').notNull(),
  totalProjects: integer('total_projects').notNull(),
  dropouts: integer('dropouts').notNull(),
  dropoutCohort: integer('dropout_cohort').notNull(),
  asOf: date('as_of', { mode: 'string' }),
  sponsorDescription: text('sponsor_description').notNull(),
  sponsorContactUrl: text('sponsor_contact_url'),
  automaticProjects: boolean('automatic_projects').notNull(),
});

export const homeFaqs = pgTable(
  'home_faqs',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => homeRevisions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    visible: boolean('visible').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const homeSponsors = pgTable(
  'home_sponsors',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => homeRevisions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    name: text('name').notNull(),
    url: text('url'),
    logoPath: text('logo_path'),
    mediaId: uuid('media_id').references(() => mediaAssetsTable.id),
    visible: boolean('visible').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);

export const homeFeaturedProjects = pgTable(
  'home_featured_projects',
  {
    revisionId: bigint('revision_id', { mode: 'number' })
      .notNull()
      .references(() => homeRevisions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    projectId: integer('project_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.ordinal] })],
);
