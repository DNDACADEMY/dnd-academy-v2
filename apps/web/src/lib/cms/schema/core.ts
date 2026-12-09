import { bigint, boolean, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const adminPermissionEnum = pgEnum('admin_permission', ['admissions', 'content']);

export const adminAccounts = pgTable('admin_accounts', {
  userId: uuid('user_id').primaryKey(),
  active: boolean('active').notNull().default(true),
});

export const adminPermissions = pgTable(
  'admin_permissions',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => adminAccounts.userId, { onDelete: 'cascade' }),
    permission: adminPermissionEnum('permission').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.permission] })],
);

export const adminAudit = pgTable('admin_audit', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  actor: uuid('actor').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  operation: text('operation').notNull(),
  target: text('target').notNull(),
});

export const adminLoginRateLimits = pgTable(
  'admin_login_rate_limits',
  {
    scope: text('scope').notNull(),
    digest: text('digest').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    hits: smallint('hits').notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.digest] })],
);
