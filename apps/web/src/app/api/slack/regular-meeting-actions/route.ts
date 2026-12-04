import { createHmac, timingSafeEqual } from 'node:crypto';

import { after } from 'next/server';
import { z } from 'zod';

import {
  formatMeetingTime,
  meetingActions,
  meetingRescheduleModal,
  slackMemberId,
} from '@/lib/cms/regular-meeting-contract';
import { runRegularMeeting } from '@/lib/cms/regular-meeting-worker';
import { openSlackView, SlackBotError, updateSlackMessage } from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';

export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store' };
const containerSchema = z.object({
  channel_id: z.string().regex(/^D[A-Z0-9]{2,49}$/),
  message_ts: z.string().regex(/^\d{9,12}\.\d{1,6}$/),
});
const identity = {
  user: z.object({ id: slackMemberId }),
  team: z.object({ id: z.string() }),
};
const modal = meetingRescheduleModal;
const action = z.object({
  type: z.literal('block_actions'),
  ...identity,
  trigger_id: z.string().min(1).max(200).optional(),
  container: containerSchema,
  actions: z.tuple([
    z.object({
      action_id: z.enum([meetingActions.confirm, meetingActions.skip, meetingActions.reschedule]),
      value: z.iso.date(),
    }),
  ]),
});
const submission = z.object({
  type: z.literal('view_submission'),
  ...identity,
  view: z.object({
    callback_id: z.literal(modal.callback),
    private_metadata: z.string().max(500),
    state: z.object({
      values: z.object({
        [modal.dateBlock]: z.object({ [modal.input]: z.object({ selected_date: z.iso.date() }) }),
        [modal.timeBlock]: z.object({
          [modal.input]: z.object({ selected_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) }),
        }),
      }),
    }),
  }),
});
const interaction = z.discriminatedUnion('type', [action, submission]);
const modalMetadata = z.object({ day: z.iso.date(), container: containerSchema });

function rescheduleView(day: string, container: z.infer<typeof containerSchema>) {
  return {
    type: 'modal',
    callback_id: modal.callback,
    private_metadata: JSON.stringify({ day, container }),
    title: { type: 'plain_text', text: '정기회의 일정 변경' },
    submit: { type: 'plain_text', text: '변경하고 승인' },
    close: { type: 'plain_text', text: '취소' },
    blocks: [
      {
        type: 'input',
        block_id: modal.dateBlock,
        label: { type: 'plain_text', text: '회의 날짜' },
        element: { type: 'datepicker', action_id: modal.input, initial_date: day },
      },
      {
        type: 'input',
        block_id: modal.timeBlock,
        label: { type: 'plain_text', text: '회의 시간 (한국 시간)' },
        element: { type: 'timepicker', action_id: modal.input, initial_time: '21:00', timezone: 'Asia/Seoul' },
      },
    ],
  };
}

function approveAfterResponse(day: string, container: z.infer<typeof containerSchema>, text: string) {
  completeConfirmationMessage(container, text);
  after(async () => {
    await runRegularMeeting(day);
  });
}

function completeConfirmationMessage(container: z.infer<typeof containerSchema>, text: string) {
  after(async () => {
    try {
      await updateSlackMessage(container.channel_id, container.message_ts, text);
    } catch (error) {
      const reason = error instanceof SlackBotError ? error.code : 'unexpected_error';
      console.warn('Could not clear regular meeting confirmation buttons', reason);
    }
  });
}

async function canOpenReschedule(day: string, memberId: string, receivedAt: string) {
  const { data: meeting, error } = await database()
    .from('regular_meetings')
    .select('state, confirmation_date')
    .eq('meeting_date', day)
    .eq('approver_id', memberId)
    .maybeSingle();
  if (error) throw new DatabaseError(error.code);
  if (!meeting || !['requesting', 'awaiting'].includes(meeting.state)) return false;

  const dayMs = 24 * 60 * 60 * 1000;
  const confirmationStart = meeting.confirmation_date
    ? Date.parse(`${meeting.confirmation_date}T00:00:00+09:00`)
    : Date.parse(`${day}T00:00:00+09:00`) - dayMs;
  const elapsedMs = Date.parse(receivedAt) - confirmationStart;
  return elapsedMs >= 9 * 60 * 60 * 1000 && elapsedMs < dayMs;
}

async function handleReschedule(data: z.infer<typeof submission>, receivedAt: string) {
  const metadata = modalMetadata.safeParse(JSON.parse(data.view.private_metadata));
  if (!metadata.success) return new Response(null, { status: 422, headers });

  const values = data.view.state.values;
  const newDay = values[modal.dateBlock][modal.input].selected_date;
  const newTime = values[modal.timeBlock][modal.input].selected_time;
  const outcome = await rpc<'approved' | 'expired' | 'unavailable' | 'invalid_date' | 'invalid_time' | 'conflict'>(
    'reschedule_regular_meeting',
    { day: metadata.data.day, member_id: data.user.id, new_day: newDay, new_time: newTime, at_time: receivedAt },
  );
  if (outcome === 'approved') {
    approveAfterResponse(
      newDay,
      metadata.data.container,
      `${newDay} ${formatMeetingTime(newTime)} (한국 시간) 정기회의로 변경해 승인했습니다. 회의록과 채널 공지를 준비합니다.`,
    );
    return new Response(null, { status: 200, headers });
  }

  const errors = {
    expired: '화요일 자정이 지나 일정을 변경할 수 없습니다.',
    unavailable: '이미 처리된 요청이거나 확인 담당자가 아닙니다.',
    invalid_date: '확인 DM을 받은 화요일 다음 날부터 다음 주 화요일까지 선택해 주세요.',
    invalid_time: '당일 리마인더를 보낼 수 있도록 오전 9시 이후로 선택해 주세요.',
    conflict: '선택한 날짜에 다른 정기회의가 있습니다.',
  };
  return Response.json(
    {
      response_action: 'errors',
      errors: { [outcome === 'invalid_time' ? modal.timeBlock : modal.dateBlock]: errors[outcome] },
    },
    { headers },
  );
}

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
  const parsed = interaction.safeParse(data);
  if (!parsed.success || parsed.data.team.id !== workspace) return new Response(null, { status: 422, headers });
  if (parsed.data.type === 'view_submission') {
    try {
      return await handleReschedule(parsed.data, receivedAt);
    } catch {
      return new Response(null, { status: 503, headers });
    }
  }
  const {
    user,
    container,
    actions: [decision],
  } = parsed.data;

  try {
    if (decision.action_id === meetingActions.reschedule) {
      if (!parsed.data.trigger_id) return new Response(null, { status: 422, headers });
      if (await canOpenReschedule(decision.value, user.id, receivedAt)) {
        await openSlackView(parsed.data.trigger_id, rescheduleView(decision.value, container));
      }
      return new Response(null, { status: 200, headers });
    }
    const outcome = await rpc<'approved' | 'skipped' | 'expired' | 'unchanged'>('decide_regular_meeting', {
      day: decision.value,
      member_id: user.id,
      confirmed: decision.action_id === meetingActions.confirm,
      at_time: receivedAt,
    });
    if (outcome !== 'unchanged') {
      const text = {
        approved: `${decision.value} 정기회의 진행을 확정했습니다. 회의록 생성과 채널 공지를 진행합니다.`,
        skipped: `${decision.value} 정기회의는 휴회로 처리했습니다.`,
        expired: `${decision.value} 정기회의의 응답 기한이 종료되었습니다. 이번 주는 휴회입니다.`,
      }[outcome];
      if (outcome === 'approved') {
        approveAfterResponse(decision.value, container, text);
      } else {
        completeConfirmationMessage(container, text);
      }
    }
    return new Response(null, { status: 200, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
