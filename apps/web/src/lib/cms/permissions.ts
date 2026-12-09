import { readAdminPermissions, type AdminPermission } from './db-helpers';
import { auth } from './supabase';

export type Permission = AdminPermission;

export async function adminSession(writable = false) {
  if (!process.env.DND_SUPABASE_URL) return null;
  const client = await auth(writable);
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) return null;
  const permissions = await readAdminPermissions(user.id);
  return { id: user.id, permissions };
}

export async function canAdmin(permission: Permission) {
  const session = await adminSession(true);
  return session?.permissions.includes(permission) ? session.id : null;
}
