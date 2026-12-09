'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { reserveAdminLogin } from '@/lib/cms/admin-login-limit';
import { readAdminPermissions } from '@/lib/cms/db-helpers';
import { auth } from '@/lib/cms/supabase';

import { adminReturnHref } from './admin-route';

export async function signIn(form: FormData) {
  const rawEmail = form.get('email');
  const password = form.get('password');
  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  let outcome = 'failed';

  if (email && email.length <= 254 && typeof password === 'string' && password && password.length <= 512) {
    try {
      if (!(await reserveAdminLogin(email, await headers()))) {
        outcome = 'limited';
      } else {
        outcome = await authenticateAdmin(email, password);
      }
    } catch {
      outcome = 'unavailable';
    }
  }
  const returnTo = adminReturnHref(form.get('returnTo'));
  if (outcome === 'success') return redirect(returnTo);
  const destination = new URL(returnTo, 'https://admin.invalid');
  destination.searchParams.set('login', outcome);
  redirect(`/admin?${destination.searchParams}${destination.hash}`);
}

async function authenticateAdmin(email: string, password: string) {
  const client = await auth(true);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error?.status === 429) return 'limited';
  if (error || !data.user) return 'failed';

  let allowed = false;
  try {
    const permissions = await readAdminPermissions(data.user.id);
    allowed = permissions.length > 0;
    return allowed ? 'success' : 'failed';
  } finally {
    if (!allowed) await client.auth.signOut({ scope: 'local' });
  }
}

export async function signOut() {
  await (await auth(true)).auth.signOut({ scope: 'local' });
  redirect('/admin');
}
