import 'server-only';
import { and, eq } from 'drizzle-orm';

import { cmsDb, type CmsExecutor } from './db';
import { DatabaseError } from './db';
import { adminAccounts, adminAudit, adminPermissions } from './schema';

export type AdminPermission = 'admissions' | 'content';

export async function readAdminPermissions(actor: string, executor: CmsExecutor = cmsDb()): Promise<AdminPermission[]> {
  const rows = await executor
    .select({ permission: adminPermissions.permission })
    .from(adminAccounts)
    .innerJoin(adminPermissions, eq(adminPermissions.userId, adminAccounts.userId))
    .where(and(eq(adminAccounts.userId, actor), eq(adminAccounts.active, true)));
  return rows.map(({ permission }) => permission);
}

export async function requireAdminRead(executor: CmsExecutor, actor: string, permission: AdminPermission) {
  const rows = await executor
    .select({ userId: adminAccounts.userId })
    .from(adminAccounts)
    .innerJoin(adminPermissions, eq(adminPermissions.userId, adminAccounts.userId))
    .where(
      and(eq(adminAccounts.userId, actor), eq(adminAccounts.active, true), eq(adminPermissions.permission, permission)),
    )
    .limit(1);
  if (!rows.length) throw new DatabaseError('42501');
}

export async function requireAdmin(executor: CmsExecutor, actor: string, permission: AdminPermission) {
  const rows = await executor
    .select({ userId: adminAccounts.userId })
    .from(adminAccounts)
    .innerJoin(adminPermissions, eq(adminPermissions.userId, adminAccounts.userId))
    .where(
      and(eq(adminAccounts.userId, actor), eq(adminAccounts.active, true), eq(adminPermissions.permission, permission)),
    )
    .for('share')
    .limit(1);
  if (!rows.length) throw new DatabaseError('42501');
}

export async function recordAudit(executor: CmsExecutor, actor: string, operation: string, target: string) {
  await executor.insert(adminAudit).values({ actor, operation, target });
}
