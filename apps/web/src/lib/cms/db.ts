import 'server-only';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from './schema';

export type CmsDatabase = PostgresJsDatabase<typeof schema>;

let cached: { url: string; db: CmsDatabase } | undefined;

export function cmsDb(): CmsDatabase {
  const url = process.env.DND_DATABASE_URL;
  if (!url) throw new Error('DND_DATABASE_URL is required');
  if (cached?.url === url) return cached.db;

  // Transaction Pooler (Supabase port 6543) requires disabling prepared statements.
  const client = postgres(url, { prepare: false, max: 3, idle_timeout: 20 });
  const db = drizzle(client, { schema });
  cached = { url, db };
  return db;
}
