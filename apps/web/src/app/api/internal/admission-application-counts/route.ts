import {
  readApplicationCountSnapshotTarget,
  saveApplicationCountSnapshot,
} from '@/lib/cms/application-count-snapshots';
import { collectApplicationCounts } from '@/lib/cms/application-counts';

import { hasWorkerCredential, workerHourRequest } from '../worker-request';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const secret = process.env.DND_APPLICATION_COUNTS_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 404, headers });
  if (!hasWorkerCredential(request, secret)) {
    return new Response(null, { status: 403, headers });
  }

  const parsed = workerHourRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 422, headers });
  const hourAt = parsed.data.hourAt;
  try {
    const target = await readApplicationCountSnapshotTarget(hourAt);
    if (!target) return Response.json({ state: 'idle' }, { headers });

    const snapshot = await collectApplicationCounts(target.ordinal);
    if (!snapshot) return Response.json({ state: 'unconfigured' }, { headers });
    const saved = await saveApplicationCountSnapshot({
      selectedHour: hourAt,
      selectedCohort: target.cohortId,
      expectedVersion: target.version,
      snapshot,
    });
    return Response.json({ state: saved ? 'saved' : 'idle' }, { headers });
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
