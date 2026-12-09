import { bigint, boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const mediaAssetsTable = pgTable('media_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  bucket: text('bucket').notNull(),
  objectKey: text('object_key').notNull(),
  mime: text('mime').notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  ready: boolean('ready').notNull().default(true),
  displayName: text('display_name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  publicationPending: boolean('publication_pending').notNull().default(false),
});

export const cmsUploads = pgTable('cms_uploads', {
  objectKey: uuid('object_key').primaryKey().defaultRandom(),
  actor: uuid('actor'),
  submissionLinkId: uuid('submission_link_id'),
  verifiedAssetId: uuid('verified_asset_id').references(() => mediaAssetsTable.id),
  mime: text('mime').notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  storageProvider: text('storage_provider').notNull().default('supabase'),
  multipartId: text('multipart_id'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const cmsMediaPublicationCopies = pgTable('cms_media_publication_copies', {
  objectKey: text('object_key').primaryKey(),
  cleanupAfter: timestamp('cleanup_after', { withTimezone: true, mode: 'string' }).notNull(),
});
