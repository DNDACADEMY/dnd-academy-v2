import { timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import { hourMs } from '@/lib/cms/organizer-application-contract';
import { organizerApplicationSource, syncOrganizerApplications } from '@/lib/cms/organizer-applications';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };
const body = z.object({ hourAt: z.iso.datetime({ offset: true }) });

export async function POST(request: Request) {
  const secret = process.env.DND_ORGANIZER_APPLICATION_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 404, headers });
  const expected = Buffer.from('Bearer ' + secret);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 403, headers });
  }

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || Date.parse(parsed.data.hourAt) !== Math.floor(Date.now() / hourMs) * hourMs) {
    return new Response(null, { status: 422, headers });
  }
  try {
    const source = organizerApplicationSource();
    if (!source) return Response.json({ state: 'unconfigured' }, { headers });
    const state = await syncOrganizerApplications(source, parsed.data.hourAt);
    return Response.json({ state }, { status: state === 'unavailable' ? 503 : 200, headers });
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
