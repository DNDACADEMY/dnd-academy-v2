import { slackBotConfigured } from '@/lib/cms/slack-bot';
import { slackNoticeReceiptReconciler } from '@/lib/cms/slack-notice-receipt-reconciler';

import { hasWorkerCredential } from '../worker-request';

export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const secret = process.env.DND_SLACK_NOTICE_RECEIPTS_WORKER_SECRET;
  if (!secret || !slackBotConfigured()) return new Response(null, { status: 404, headers });
  if (!hasWorkerCredential(request, secret)) return new Response(null, { status: 403, headers });

  try {
    const { checked, confirmed, failed, retryAfter } = await slackNoticeReceiptReconciler.run();
    return Response.json(
      { checked, confirmed, failed },
      {
        status: failed ? 503 : 200,
        headers: retryAfter ? { ...headers, 'Retry-After': String(retryAfter) } : headers,
      },
    );
  } catch {
    return Response.json({ state: 'unavailable' }, { status: 503, headers });
  }
}
