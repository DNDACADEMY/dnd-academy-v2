import { cache } from 'react';

import { readAdminPermissions, type AdminPermission } from './db-helpers';
import { auth } from './supabase';
import { getCachedJwks } from './supabase-jwks';

export type Permission = AdminPermission;

async function readAdminSession(writable: boolean) {
  const url = process.env.DND_SUPABASE_URL;
  if (!url) return null;
  const [client, jwks] = await Promise.all([auth(writable), getCachedJwks(url)]);
  const { data, error } = await client.auth.getClaims(undefined, jwks ? { jwks } : undefined);
  const userId = typeof data?.claims?.sub === 'string' ? data.claims.sub : null;
  if (error || !userId) return null;
  const permissions = await readAdminPermissions(userId);
  return { id: userId, permissions };
}

const cachedReadOnlyAdminSession = cache(() => readAdminSession(false));

export async function adminSession(writable = false) {
  return writable ? readAdminSession(true) : cachedReadOnlyAdminSession();
}

export async function canAdmin(permission: Permission) {
  const session = await adminSession(true);
  return session?.permissions.includes(permission) ? session.id : null;
}
