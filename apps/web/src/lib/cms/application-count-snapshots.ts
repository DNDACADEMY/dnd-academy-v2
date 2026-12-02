import 'server-only';
import type { ApplicationCountHistoryRow, ApplicationCounts, CountResult } from './application-count-contract';
import { rpc } from './supabase';

type Snapshot = {
  hourAt: string;
  origin: NonNullable<ApplicationCounts['origin']>;
  designer: Exclude<CountResult, string> | null;
  developer: (NonNullable<ApplicationCounts['development']> & { readAt: string }) | null;
};

export async function readApplicationCounts(actor: string, ordinal: number): Promise<ApplicationCounts> {
  const snapshot = await rpc<Snapshot | null>('read_application_count_snapshot', { actor, ordinal });
  if (!snapshot) {
    return { hourAt: null, tracks: { designer: 'unconfigured', backend: 'unconfigured', frontend: 'unconfigured' } };
  }
  const { hourAt, origin, designer, developer } = snapshot;
  const frontendCounts = Object.entries(developer?.positions ?? {}).filter(([role]) => role !== 'backend');
  const pending = developer ? 'unconfigured' : 'unavailable';
  return {
    hourAt,
    origin,
    tracks: {
      designer: designer ?? 'unavailable',
      backend:
        developer?.positions.backend === undefined
          ? pending
          : { count: developer.positions.backend, readAt: developer.readAt },
      frontend:
        developer && frontendCounts.length
          ? { count: frontendCounts.reduce((sum, [, count]) => sum + count, 0), readAt: developer.readAt }
          : pending,
    },
    development: developer ? { positions: developer.positions, unclassified: developer.unclassified } : undefined,
  };
}

export function readApplicationCountHistory(actor: string, ordinal: number, day: string) {
  return rpc<ApplicationCountHistoryRow[]>('read_application_count_history', { actor, ordinal, selected_day: day });
}

export function readApplicationCountDailyHistory(actor: string, ordinal: number, through: string) {
  return rpc<ApplicationCountHistoryRow[]>('read_application_count_daily_history', {
    actor,
    ordinal,
    through_day: through,
  });
}
