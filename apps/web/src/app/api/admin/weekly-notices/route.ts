import { canAdmin } from '@/lib/cms/permissions';
import {
  cancelScheduledSlackMessage,
  listSlackChannels,
  postSlackMessage,
  scheduleSlackMessage,
  slackBotConfigured,
  SlackBotError,
} from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';
import {
  formatWeeklyNotice,
  SLACK_CANCEL_BUFFER_MS,
  noticeTimeInSeoul,
  weeklyPeriodsRequest,
  type WeeklyPeriod,
  type WeeklyNotice,
  weeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
} from '@/lib/cms/weekly-slack-notices-contract';

const headers = { 'Cache-Control': 'private, no-store' };
const noticeColumns =
  'cohort_id,week,channel_id,title,body,revision,state,slack_ts,sent_at,scheduled_at,slack_scheduled_id,delivery_ref';
const periodColumns = 'week,starts_on,ends_on';

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

export async function GET(request: Request) {
  if (!(await canAdmin('content'))) return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  const query = new URL(request.url).searchParams;
  const selected = Number(query.get('cohort'));
  const db = database();
  const cohorts = await db.from('cohorts').select('id,ordinal').order('ordinal', { ascending: false });
  if (cohorts.error) return reply({ message: '기수 목록을 불러오지 못했습니다.' }, 503);
  const cohort = cohorts.data.find(({ id }) => id === selected) ?? cohorts.data[0];
  const [notices, periods, channels] = await Promise.all([
    cohort
      ? db.from('weekly_slack_notices').select(noticeColumns).eq('cohort_id', cohort.id).order('week')
      : Promise.resolve({ data: [], error: null }),
    cohort
      ? db.from('cohort_week_periods').select(periodColumns).eq('cohort_id', cohort.id).order('week')
      : Promise.resolve({ data: [], error: null }),
    slackBotConfigured() ? listSlackChannels().catch(() => null) : Promise.resolve(null),
  ]);
  if (notices.error || periods.error) return reply({ message: '주차 공지를 불러오지 못했습니다.' }, 503);
  return reply({
    cohorts: cohorts.data,
    notices: notices.data as WeeklyNotice[],
    periods: periods.data as WeeklyPeriod[],
    channels,
  } satisfies WeeklyNoticeWorkspace);
}

export async function POST(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  ) {
    return reply({ message: '요청 형식을 확인해 주세요.' }, 415);
  }
  const actor = await canAdmin('content');
  if (!actor) return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  const body: unknown = await request.json().catch(() => null);
  const periods = weeklyPeriodsRequest.safeParse(body);
  if (periods.success) {
    const input = periods.data;
    try {
      return reply({
        periods: await rpc<WeeklyPeriod[]>('save_cohort_week_periods', {
          actor,
          target_cohort: input.cohortId,
          expected_periods: input.expected,
          next_periods: input.periods,
        }),
      });
    } catch (error) {
      return databaseError(error);
    }
  }
  const input = weeklyNoticeRequest.safeParse(body);
  if (!input.success) return reply({ message: '기수, 주차와 공지 내용을 확인해 주세요.' }, 422);

  const { cohortId, week, revision } = input.data;
  const key = { target_cohort: cohortId, target_week: week };
  try {
    if (input.data.action === 'save') {
      const { channelId, title, body } = input.data;
      const notice = await rpc<WeeklyNotice>('save_weekly_slack_notice', {
        ...key,
        actor,
        expected_revision: revision,
        target_channel: channelId,
        next_title: title,
        next_body: body,
      });
      return reply({ notice });
    }

    const action = input.data.action;
    const scheduledAt = action === 'schedule' ? noticeTimeInSeoul(input.data.scheduledLocal) : null;
    if (
      scheduledAt !== null &&
      (!Number.isFinite(scheduledAt) || scheduledAt <= Date.now() || scheduledAt > Date.now() + 120 * 86_400_000)
    )
      return reply({ message: '현재 이후 120일 이내의 한국시간을 선택해 주세요.' }, 422);

    const db = database();
    const [current, cohort, period] = await Promise.all([
      db
        .from('weekly_slack_notices')
        .select('channel_id,revision,state,scheduled_at')
        .eq('cohort_id', cohortId)
        .eq('week', week)
        .maybeSingle(),
      db.from('cohorts').select('ordinal').eq('id', cohortId).maybeSingle(),
      db.from('cohort_week_periods').select(periodColumns).eq('cohort_id', cohortId).eq('week', week).maybeSingle(),
    ]);
    if (current.error || cohort.error || period.error)
      return reply({ message: '저장된 공지를 확인할 수 없습니다.' }, 503);
    const saved = current.data;
    const permittedStates = action === 'cancel' ? ['scheduled'] : ['draft', 'failed'];
    if (!cohort.data || !saved || saved.revision !== revision || !permittedStates.includes(saved.state)) {
      return reply({ message: '공지 상태가 바뀌었습니다. 최신 공지를 다시 열어 주세요.' }, 409);
    }
    if (
      action === 'cancel' &&
      (!saved.scheduled_at || Date.parse(saved.scheduled_at) <= Date.now() + SLACK_CANCEL_BUFFER_MS)
    ) {
      return reply({ message: '발송까지 5분 이하로 남으면 예약을 취소할 수 없습니다.' }, 422);
    }
    if (!(await listSlackChannels()).some(({ id }) => id === saved.channel_id)) {
      return reply({ message: '디디를 채널에 초대한 뒤 다시 시도해 주세요.' }, 422);
    }
    const channelId = saved.channel_id;
    const ordinal = cohort.data.ordinal;
    const weekPeriod = (period.data as WeeklyPeriod | null) ?? undefined;
    if (action !== 'send') {
      const claim =
        action === 'schedule' ? 'claim_tracked_weekly_notice_reservation' : 'claim_weekly_notice_reservation';
      const notice = await rpc<WeeklyNotice>(claim, {
        ...key,
        actor,
        expected_revision: revision,
        target_channel: channelId,
        requested_at: scheduledAt === null ? null : new Date(scheduledAt).toISOString(),
      });
      let reservationId: string | null = null;
      let outcome: 'scheduled' | 'draft' | 'failed' | 'unknown';
      try {
        if (scheduledAt !== null) {
          if (!notice.delivery_ref) throw new Error('Missing delivery reference');
          reservationId = await scheduleSlackMessage(
            channelId,
            formatWeeklyNotice(ordinal, week, notice.title, notice.body, weekPeriod, true),
            scheduledAt / 1000,
            notice.delivery_ref,
          );
          outcome = 'scheduled';
        } else {
          if (!notice.slack_scheduled_id) throw new Error('Missing reservation receipt');
          await cancelScheduledSlackMessage(channelId, notice.slack_scheduled_id);
          outcome = 'draft';
        }
      } catch (error) {
        const knownFailure = error instanceof SlackBotError && !error.uncertain;
        outcome = !knownFailure ? 'unknown' : action === 'cancel' ? 'scheduled' : 'failed';
      }
      const finished = await rpc<WeeklyNotice>('finish_weekly_notice_reservation', {
        ...key,
        expected_revision: notice.revision,
        outcome,
        reservation_id: reservationId,
      });
      return reply({
        notice: finished,
        error: action === 'cancel' && outcome === 'scheduled' ? 'Slack에서 예약을 취소하지 못했습니다.' : undefined,
      });
    }

    const notice = await rpc<WeeklyNotice>('claim_weekly_slack_notice', {
      ...key,
      actor,
      expected_revision: revision,
      target_channel: channelId,
    });
    let ts: string | null = null;
    let outcome: 'sent' | 'failed' | 'unknown' = 'sent';
    try {
      ts = await postSlackMessage(
        channelId,
        formatWeeklyNotice(ordinal, notice.week, notice.title, notice.body, weekPeriod),
        { plainText: true },
      );
    } catch (error) {
      outcome = error instanceof SlackBotError && !error.uncertain ? 'failed' : 'unknown';
    }
    const finished = await rpc<WeeklyNotice>('finish_weekly_slack_notice', {
      ...key,
      expected_revision: notice.revision,
      outcome,
      message_ts: ts,
    });
    return reply({ notice: finished });
  } catch (error) {
    return databaseError(error);
  }
}

function databaseError(error: unknown) {
  if (error instanceof DatabaseError && error.code === '42501') {
    return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  }
  if (error instanceof DatabaseError && error.code === '40001') {
    return reply({ message: '저장된 내용이 바뀌었습니다. 다시 조회해 주세요.' }, 409);
  }
  if (error instanceof DatabaseError && ['22023', '22007', '22008', '23503'].includes(error.code)) {
    return reply({ message: '기수, 주차 기간과 발송 시간을 확인해 주세요.' }, 422);
  }
  return reply({ message: '요청 결과를 확인할 수 없습니다. 공지 상태를 다시 조회해 주세요.' }, 503);
}
