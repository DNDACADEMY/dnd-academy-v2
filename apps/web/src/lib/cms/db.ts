import 'server-only';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from './schema';

export class DatabaseError extends Error {
  constructor(readonly code: string) {
    super('Database request failed');
  }
}

export type CmsDatabase = PostgresJsDatabase<typeof schema>;
export type CmsTransaction = Parameters<Parameters<CmsDatabase['transaction']>[0]>[0];
export type CmsExecutor = CmsDatabase | CmsTransaction;

let cached: { url: string; db: CmsDatabase } | undefined;

export function cmsDb(): CmsDatabase {
  const url = process.env.DND_DATABASE_URL;
  if (!url) throw new Error('DND_DATABASE_URL is required');
  if (cached?.url === url) return cached.db;

  // Transaction Pooler (Supabase port 6543) requires disabling prepared statements.
  const client = postgres(url, { prepare: false, max: 10, idle_timeout: 20, connect_timeout: 10 });
  const db = drizzle(client, { schema });
  cached = { url, db };
  return db;
}

export function pgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  if ('cause' in error) return pgErrorCode(error.cause);
  return undefined;
}

export function toDatabaseError(error: unknown): DatabaseError {
  if (error instanceof DatabaseError) return error;
  return new DatabaseError(pgErrorCode(error) ?? 'DATABASE_ERROR');
}

export async function withDbError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw toDatabaseError(error);
  }
}
