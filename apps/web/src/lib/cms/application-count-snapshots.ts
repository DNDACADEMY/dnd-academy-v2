import 'server-only';
import type { ApplicationCounts, CountResult } from './application-count-contract';
import { rpc } from './supabase';

type Snapshot = {
  hourAt: string;
  designer: Exclude<CountResult, string> | null;
  developer: (NonNullable<ApplicationCounts['development']> & { readAt: string }) | null;
};

export async function readApplicationCounts(actor: string, ordinal: number): Promise<ApplicationCounts> {
  const snapshot = await rpc<Snapshot | null>('read_application_count_snapshot', { actor, ordinal });
  if (!snapshot) {
    return { hourAt: null, tracks: { designer: 'unconfigured', backend: 'unconfigured', frontend: 'unconfigured' } };
  }
  const { hourAt, designer, developer } = snapshot;
  const frontendCounts = Object.entries(developer?.positions ?? {}).filter(([role]) => role !== 'backend');
  const pending = developer ? 'unconfigured' : 'unavailable';
  return {
    hourAt,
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
