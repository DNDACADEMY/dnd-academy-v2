import 'server-only';
import { createHash } from 'node:crypto';

import type { ApplicationCountBackfillPreview } from './application-count-contract';
import { buildHourlyHistory } from './application-count-history';
import { collectApplicationHistory } from './application-counts';
import { rpc } from './supabase';

type BackfillWindow = {
  cohortId: number;
  version: number;
  startsAt: string;
  cutoff: string;
  existingHours: string[];
};

export async function prepareApplicationCountBackfill(actor: string, ordinal: number) {
  const window = await rpc<BackfillWindow | null>('application_count_backfill_window', { actor, ordinal });
  if (!window) return null;
  const history = await collectApplicationHistory(ordinal);
  if (!history) return null;
  const rows = buildHourlyHistory(history, window.startsAt, window.cutoff);
  const receipt = createHash('sha256')
    .update(JSON.stringify([window.cohortId, window.version, window.startsAt, window.cutoff, rows]))
    .digest('hex');
  const existing = new Set(window.existingHours.map((hour) => new Date(hour).toISOString()));
  const missing = rows.filter(({ hourAt }) => !existing.has(hourAt));
  const preview: ApplicationCountBackfillPreview = {
    receipt: missing.length ? receipt : null,
    pending: missing.length,
    existing: rows.length - missing.length,
    from: missing[0]?.hourAt ?? null,
    to: missing.at(-1)?.hourAt ?? null,
    latest: missing.at(-1) ?? null,
  };
  return { preview, window, missing };
}

export function saveApplicationCountBackfill(
  actor: string,
  prepared: NonNullable<Awaited<ReturnType<typeof prepareApplicationCountBackfill>>>,
) {
  return rpc<number>('save_application_count_backfill', {
    actor,
    selected_cohort: prepared.window.cohortId,
    expected_version: prepared.window.version,
    snapshots: prepared.missing,
  });
}
