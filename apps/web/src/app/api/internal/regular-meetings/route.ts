import { regularMeetingsConfigured, runRegularMeeting } from '@/lib/cms/regular-meeting-worker';

import { hasWorkerCredential } from '../worker-request';

const headers = { 'Cache-Control': 'private, no-store' };
export const maxDuration = 30;

export async function POST(request: Request) {
  const secret = process.env.DND_MEETING_WORKER_SECRET;
  if (!secret || !regularMeetingsConfigured()) return new Response(null, { status: 404, headers });
  if (!hasWorkerCredential(request, secret)) return new Response(null, { status: 403, headers });
  try {
    const state = await runRegularMeeting();
    return Response.json({ state }, { headers, status: state === 'needs_review' ? 503 : 200 });
  } catch {
    return Response.json({ state: 'unavailable' }, { headers, status: 503 });
  }
}
