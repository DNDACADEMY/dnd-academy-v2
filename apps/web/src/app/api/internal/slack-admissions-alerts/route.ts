import { timingSafeEqual } from 'node:crypto';

import { deliverSlackAdmissionAlerts } from '@/lib/cms/slack-admissions';
import { slackBotConfigured } from '@/lib/cms/slack-bot';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const secret = process.env.DND_SLACK_ADMISSIONS_WORKER_SECRET;
  if (!secret || !slackBotConfigured()) return new Response(null, { status: 404, headers });
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 403, headers });
  }

  try {
    await deliverSlackAdmissionAlerts();
    return Response.json({ state: 'checked' }, { headers });
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
