import { z } from 'zod';

import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  postSlackMessage,
  scheduleSlackMessage,
  SlackBotError,
  slackBotConfigured,
} from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';
import {
  formatWeeklyNotice,
  noticeTimeInSeoul,
  SLACK_CANCEL_BUFFER_MS,
  standaloneNoticeRequest,
  type StandaloneNotice,
  type StandaloneNoticeWorkspace,
} from '@/lib/cms/weekly-slack-notices-contract';

const headers = { 'Cache-Control': 'private, no-store' };
const noticeColumns =
  'id,cohort_id,channel_id,title,body,revision,state,slack_ts,sent_at,scheduled_at,slack_scheduled_id,delivery_ref,created_at';

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

export async function GET(request: Request) {
  if (!(await canAdmin('content'))) return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  const input = z.coerce.number().int().positive().safe().safeParse(new URL(request.url).searchParams.get('cohort'));
  if (!input.success) return reply({ message: '조회 기수를 확인해 주세요.' }, 422);

  const db = database();
  const [cohort, notices, channels] = await Promise.all([
    db.from('cohorts').select('id,ordinal').eq('id', input.data).maybeSingle(),
    db
      .from('standalone_slack_notices')
      .select(noticeColumns)
      .eq('cohort_id', input.data)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
    slackBotConfigured() ? listSlackChannels().catch(() => null) : Promise.resolve(null),
  ]);
  if (cohort.error || notices.error) return reply({ message: '별도 공지를 불러오지 못했습니다.' }, 503);
  if (!cohort.data) return reply({ message: '조회 기수를 확인해 주세요.' }, 404);
  return reply({
    cohort: cohort.data,
    notices: notices.data as StandaloneNotice[],
    channels,
  } satisfies StandaloneNoticeWorkspace);
}

export async function POST(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return reply({ message: '요청 형식을 확인해 주세요.' }, 415);

  const actor = await canAdmin('content');
  if (!actor) return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  const input = standaloneNoticeRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply({ message: '기수와 공지 내용을 확인해 주세요.' }, 422);
  const { action, cohortId, noticeId, revision } = input.data;
  const key = { target_cohort: cohortId, target_id: noticeId };

  try {
    if (action === 'save') {
      const { channelId, title, body } = input.data;
      if (!(await listSlackChannels()).some(({ id }) => id === channelId))
        return reply({ message: '디디를 채널에 초대한 뒤 다시 시도해 주세요.' }, 422);
      const notice = await rpc<StandaloneNotice>('save_standalone_slack_notice', {
        ...key,
        actor,
        expected_revision: revision,
        target_channel: channelId,
        next_title: title,
        next_body: body,
      });
      return reply({ notice });
    }

    const scheduledAt = action === 'schedule' ? noticeTimeInSeoul(input.data.scheduledLocal) : null;
    if (
      scheduledAt !== null &&
      (!Number.isFinite(scheduledAt) || scheduledAt <= Date.now() || scheduledAt > Date.now() + 120 * 86_400_000)
    )
      return reply({ message: '현재 이후 120일 이내의 한국시간을 선택해 주세요.' }, 422);

    const db = database();
    const [cohort, current] = await Promise.all([
      db.from('cohorts').select('ordinal').eq('id', cohortId).maybeSingle(),
      db
        .from('standalone_slack_notices')
        .select('channel_id,revision,state,scheduled_at')
        .eq('cohort_id', cohortId)
        .eq('id', noticeId)
        .maybeSingle(),
    ]);
    if (cohort.error || current.error) return reply({ message: '저장된 공지를 확인할 수 없습니다.' }, 503);
    const saved = current.data;
    const states = action === 'cancel' ? ['scheduled'] : ['draft', 'failed'];
    if (!cohort.data || !saved || saved.revision !== revision || !states.includes(saved.state))
      return reply({ message: '공지 상태가 바뀌었습니다. 최신 공지를 다시 열어 주세요.' }, 409);
    if (
      action === 'cancel' &&
      (!saved.scheduled_at || Date.parse(saved.scheduled_at) <= Date.now() + SLACK_CANCEL_BUFFER_MS)
    )
      return reply({ message: '발송까지 5분 이하로 남으면 예약을 취소할 수 없습니다.' }, 422);
    if (!(await listSlackChannels()).some(({ id }) => id === saved.channel_id))
      return reply({ message: '디디를 채널에 초대한 뒤 다시 시도해 주세요.' }, 422);

    const notice = await rpc<StandaloneNotice>('claim_standalone_slack_notice', {
      ...key,
      actor,
      expected_revision: revision,
      target_channel: saved.channel_id,
      delivery_action: action,
      requested_at: scheduledAt === null ? null : new Date(scheduledAt).toISOString(),
    });
    let slackResult: string | null = null;
    let outcome: 'draft' | 'sent' | 'scheduled' | 'failed' | 'unknown';
    try {
      if (action === 'cancel') {
        if (!notice.slack_scheduled_id) throw new Error('Missing Slack reservation ID');
        await cancelScheduledSlackMessage(notice.channel_id, notice.slack_scheduled_id);
        outcome = 'draft';
      } else if (scheduledAt !== null) {
        if (!notice.delivery_ref) throw new Error('Missing Slack delivery reference');
        const message = formatWeeklyNotice(cohort.data.ordinal, undefined, notice.title, notice.body, undefined, true);
        slackResult = await scheduleSlackMessage(notice.channel_id, message, scheduledAt / 1000, notice.delivery_ref);
        outcome = 'scheduled';
      } else {
        const message = formatWeeklyNotice(cohort.data.ordinal, undefined, notice.title, notice.body);
        slackResult = await postSlackMessage(notice.channel_id, message, { plainText: true });
        outcome = 'sent';
      }
    } catch (error) {
      const known = error instanceof SlackBotError && !error.uncertain;
      outcome = known ? (action === 'cancel' ? 'scheduled' : 'failed') : 'unknown';
    }

    const finished = await rpc<StandaloneNotice>('finish_standalone_slack_notice', {
      ...key,
      expected_revision: notice.revision,
      outcome,
      slack_result: slackResult,
    });
    return reply({
      notice: finished,
      error: action === 'cancel' && outcome === 'scheduled' ? 'Slack에서 예약을 취소하지 못했습니다.' : undefined,
    });
  } catch (error) {
    if (error instanceof DatabaseError) {
      if (error.code === '42501') return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
      if (error.code === '40001') return reply({ message: '저장된 내용이 바뀌었습니다. 다시 조회해 주세요.' }, 409);
      if (['22023', '23503'].includes(error.code)) return reply({ message: '기수와 발송 시간을 확인해 주세요.' }, 422);
    }
    return reply({ message: '요청 결과를 확인할 수 없습니다. 공지 상태를 다시 조회해 주세요.' }, 503);
  }
}
