import {
  regularMeetingsConfigured,
  runRegularMeeting,
  runRegularMeetingReminder,
} from '@/lib/cms/regular-meeting-worker';

import { hasWorkerCredential } from '../worker-request';

const headers = { 'Cache-Control': 'private, no-store' };
export const maxDuration = 30;

export async function POST(request: Request) {
  const secret = process.env.DND_MEETING_WORKER_SECRET;
  if (!secret || !regularMeetingsConfigured()) return new Response(null, { status: 404, headers });
  if (!hasWorkerCredential(request, secret)) return new Response(null, { status: 403, headers });
  const [claim, reminder] = await Promise.allSettled([runRegularMeeting(), runRegularMeetingReminder()]);
  const state = claim.status === 'fulfilled' ? claim.value : 'unavailable';
  const reminderState = reminder.status === 'fulfilled' ? reminder.value : 'unavailable';
  const failed = [state, reminderState].some((result) => result === 'needs_review' || result === 'unavailable');
  return Response.json({ state, reminder: reminderState }, { headers, status: failed ? 503 : 200 });
}
