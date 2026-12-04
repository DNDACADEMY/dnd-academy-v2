import { z } from 'zod';

import { canAdmin } from '@/lib/cms/permissions';
import { findScheduledSlackReceipt, SlackBotError, slackBotConfigured } from '@/lib/cms/slack-bot';
import { database, rpc } from '@/lib/cms/supabase';
import type { WeeklyNotice } from '@/lib/cms/weekly-slack-notices-contract';

const headers = { 'Cache-Control': 'private, no-store' };
const checkRequest = z.object({
  cohortId: z.number().int().positive().safe(),
  week: z.number().int().min(1).max(52),
});

type DeliveryClaim = WeeklyNotice & { delivery_ref: string | null };

export async function POST(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return Response.json({ notice: null }, { status: 415, headers });
  if (!(await canAdmin('content'))) return Response.json({ notice: null }, { status: 403, headers });

  const input = checkRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ notice: null }, { status: 422, headers });
  const { cohortId, week } = input.data;
  const key = { target_cohort: cohortId, target_week: week };

  try {
    const claim = slackBotConfigured()
      ? await rpc<DeliveryClaim | null>('claim_weekly_notice_receipt_check', key)
      : null;
    if (claim?.delivery_ref && claim.scheduled_at) {
      const messageTs = await findScheduledSlackReceipt(
        claim.channel_id,
        Date.parse(claim.scheduled_at),
        claim.delivery_ref,
        Date.now(),
      );
      if (!messageTs) return Response.json({ notice: null }, { headers });
      await rpc<WeeklyNotice | null>('record_weekly_notice_receipt', {
        ...key,
        expected_revision: claim.revision,
        expected_ref: claim.delivery_ref,
        message_ts: messageTs,
      });
    }

    // A different dashboard or editor may have confirmed the same reservation.
    const { data, error } = await database()
      .from('weekly_slack_notices')
      .select('cohort_id,week,channel_id,title,body,revision,state,slack_ts,sent_at,scheduled_at,slack_scheduled_id')
      .eq('cohort_id', cohortId)
      .eq('week', week)
      .eq('state', 'sent')
      .maybeSingle();
    if (error) throw error;
    return Response.json({ notice: data }, { headers });
  } catch (error) {
    const retryAfter = error instanceof SlackBotError ? error.retryAfter : undefined;
    return Response.json(
      { notice: null },
      { status: 503, headers: retryAfter ? { ...headers, 'Retry-After': String(retryAfter) } : headers },
    );
  }
}
