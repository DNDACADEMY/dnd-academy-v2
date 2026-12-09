import 'server-only';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

import { sql } from 'drizzle-orm';

import { cmsDb, withDbError } from './db';

function clientNetwork(requestHeaders: Headers) {
  if (!process.env.VERCEL) return null;
  const ip = requestHeaders.get('x-vercel-forwarded-for')?.trim() ?? '';
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6 || ip.includes('%')) return null;

  const normalized = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const mappedV4 = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(normalized);
  if (mappedV4) {
    const [high, low] = mappedV4.slice(1).map((word) => Number.parseInt(word, 16));
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  const [leading, trailing] = normalized.split('::');
  const start = leading ? leading.split(':') : [];
  const end = trailing ? trailing.split(':') : [];
  return [...start, ...Array(8 - start.length - end.length).fill('0'), ...end].slice(0, 4).join(':') + '::/64';
}

export async function reserveAdminLogin(email: string, requestHeaders: Headers): Promise<boolean> {
  const secret = process.env.DND_SUPABASE_SERVICE_KEY;
  if (!secret) throw new Error('Admin login rate limiter is unavailable');

  const digest = (scope: string, value: string) =>
    createHmac('sha256', secret).update('admin-login\0').update(scope).update('\0').update(value).digest('hex');
  const account = email.toLowerCase();
  const network = clientNetwork(requestHeaders);
  const buckets = [
    ...(network
      ? ([
          { scope: 'network', digest: digest('network', network), quota: 20 },
          { scope: 'network_account', digest: digest('network_account', `${network}\0${account}`), quota: 5 },
        ] as const)
      : []),
    { scope: 'account', digest: digest('account', account), quota: 15 },
  ] as const;

  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      // Consume buckets in a fixed order. Rejected network attempts cannot exhaust the account bucket.
      for (const bucket of buckets) {
        const rows = await tx.execute(sql`
          insert into public.admin_login_rate_limits as rate (scope, digest, expires_at, hits)
          values (${bucket.scope}, ${bucket.digest}, clock_timestamp() + interval '15 minutes', 1)
          on conflict (scope, digest) do update
            set hits = case when rate.expires_at <= clock_timestamp() then 1 else rate.hits + 1 end,
                expires_at = case when rate.expires_at <= clock_timestamp() then excluded.expires_at else rate.expires_at end
            where rate.expires_at <= clock_timestamp() or rate.hits < ${bucket.quota}
          returning scope
        `);
        if (!rows.length) return false;
      }

      await tx.execute(sql`
        delete from public.admin_login_rate_limits rate
        using (
          select scope, digest from public.admin_login_rate_limits
          where expires_at <= clock_timestamp()
          order by expires_at
          limit 64
          for update skip locked
        ) expired
        where rate.scope = expired.scope and rate.digest = expired.digest
      `);
      return true;
    }),
  );
}
