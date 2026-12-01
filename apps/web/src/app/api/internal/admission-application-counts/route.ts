import { timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import { collectApplicationCounts } from '@/lib/cms/application-counts';
import { rpc } from '@/lib/cms/supabase';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };
const body = z.object({ hourAt: z.iso.datetime({ offset: true }) });

export async function POST(request: Request) {
  const secret = process.env.DND_APPLICATION_COUNTS_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 404, headers });
  const expected = Buffer.from('Bearer ' + secret);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 403, headers });
  }

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 422, headers });
  const hourAt = parsed.data.hourAt;
  try {
    const target = await rpc<{ cohortId: number; ordinal: number; version: number } | null>(
      'application_count_snapshot_target',
      { selected_hour: hourAt },
    );
    if (!target) return Response.json({ state: 'idle' }, { headers });

    const snapshot = await collectApplicationCounts(target.ordinal);
    if (!snapshot) return Response.json({ state: 'unconfigured' }, { headers });
    const saved = await rpc<boolean>('save_application_count_snapshot', {
      selected_hour: hourAt,
      selected_cohort: target.cohortId,
      expected_version: target.version,
      snapshot,
    });
    return Response.json({ state: saved ? 'saved' : 'idle' }, { headers });
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
