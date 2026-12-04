import { createHmac, timingSafeEqual } from 'node:crypto';

import { after } from 'next/server';
import { z } from 'zod';

import { meetingActions, slackMemberId } from '@/lib/cms/regular-meeting-contract';
import { runRegularMeeting } from '@/lib/cms/regular-meeting-worker';
import { updateSlackMessage } from '@/lib/cms/slack-bot';
import { rpc } from '@/lib/cms/supabase';

export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store' };
const action = z.object({
  type: z.literal('block_actions'),
  user: z.object({ id: slackMemberId }),
  team: z.object({ id: z.string() }),
  container: z.object({
    channel_id: z.string().regex(/^D[A-Z0-9]{2,49}$/),
    message_ts: z.string().regex(/^\d{9,12}\.\d{1,6}$/),
  }),
  actions: z.tuple([
    z.object({
      action_id: z.enum([meetingActions.confirm, meetingActions.skip]),
      value: z.iso.date(),
    }),
  ]),
});

function validSlackSignature(request: Request, body: string, secret: string) {
  const timestamp = request.headers.get('x-slack-request-timestamp') ?? '';
  const signature = request.headers.get('x-slack-signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || !/^v0=[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'));
}

export async function POST(request: Request) {
  const receivedAt = new Date().toISOString();
  const secret = process.env.DND_MEETING_SLACK_SIGNING_SECRET;
  const workspace = process.env.DND_MEETING_SLACK_TEAM_ID;
  if (!secret || !workspace) return new Response(null, { status: 404, headers });
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return new Response(null, { status: 415, headers });
  }

  const raw = await request.text();
  if (raw.length > 65536 || !validSlackSignature(request, raw, secret)) {
    return new Response(null, { status: 403, headers });
  }
  const payload = new URLSearchParams(raw).get('payload');
  let data: unknown;
  try {
    data = JSON.parse(payload ?? '');
  } catch {
    return new Response(null, { status: 422, headers });
  }
  const parsed = action.safeParse(data);
  if (!parsed.success || parsed.data.team.id !== workspace) return new Response(null, { status: 422, headers });
  const {
    user,
    container,
    actions: [decision],
  } = parsed.data;
  const confirmed = decision.action_id === meetingActions.confirm;

  try {
    const outcome = await rpc<'approved' | 'skipped' | 'expired' | 'unchanged'>('decide_regular_meeting', {
      day: decision.value,
      member_id: user.id,
      confirmed,
      at_time: receivedAt,
    });
    if (outcome !== 'unchanged') {
      const text = {
        approved: `${decision.value} 정기회의 진행을 확정했습니다. 회의록 생성과 채널 공지를 진행합니다.`,
        skipped: `${decision.value} 정기회의는 휴회로 처리했습니다.`,
        expired: `${decision.value} 정기회의의 응답 기한이 종료되었습니다. 이번 주는 휴회입니다.`,
      }[outcome];
      after(() => updateSlackMessage(container.channel_id, container.message_ts, text).catch(() => undefined));
      if (outcome === 'approved') {
        // Acknowledge Slack first. The worker claims the exact date, and Cron can pick up an unclaimed approval.
        after(async () => {
          await runRegularMeeting(decision.value);
        });
      }
    }
    return new Response(null, { status: 200, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
