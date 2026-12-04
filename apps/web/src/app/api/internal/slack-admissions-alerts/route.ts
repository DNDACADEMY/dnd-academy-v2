import { z } from 'zod';

import { deliverSlackAdmissionAlert } from '@/lib/cms/slack-admissions';
import { slackBotConfigured } from '@/lib/cms/slack-bot';

import { hasWorkerCredential } from '../worker-request';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };
const deliveryRequest = z.object({
  deliveryId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});

export async function POST(request: Request) {
  const secret = process.env.DND_SLACK_ADMISSIONS_WORKER_SECRET;
  if (!secret || !slackBotConfigured()) return new Response(null, { status: 404, headers });
  if (!hasWorkerCredential(request, secret)) {
    return new Response(null, { status: 403, headers });
  }

  const body = deliveryRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 422, headers });

  try {
    await deliverSlackAdmissionAlert(body.data.deliveryId);
    return Response.json({ state: 'checked' }, { headers });
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
