import { canAdmin } from '@/lib/cms/permissions';
import { listSlackChannels, postSlackMessage, slackBotConfigured, SlackBotError } from '@/lib/cms/slack-bot';
import { database, DatabaseError, rpc } from '@/lib/cms/supabase';
import {
  formatWeeklyNotice,
  type WeeklyNotice,
  weeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
} from '@/lib/cms/weekly-slack-notices-contract';

const headers = { 'Cache-Control': 'private, no-store' };
const noticeColumns = 'cohort_id,week,channel_id,title,body,revision,state,slack_ts,sent_at';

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
  const [notices, channels] = await Promise.all([
    cohort
      ? db.from('weekly_slack_notices').select(noticeColumns).eq('cohort_id', cohort.id).order('week')
      : Promise.resolve({ data: [], error: null }),
    slackBotConfigured() ? listSlackChannels().catch(() => null) : Promise.resolve(null),
  ]);
  if (notices.error) return reply({ message: '주차 공지를 불러오지 못했습니다.' }, 503);
  return reply({
    cohorts: cohorts.data,
    notices: notices.data as WeeklyNotice[],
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
  const input = weeklyNoticeRequest.safeParse(await request.json().catch(() => null));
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

    const db = database();
    const [current, cohort] = await Promise.all([
      db
        .from('weekly_slack_notices')
        .select('channel_id,revision,state')
        .eq('cohort_id', cohortId)
        .eq('week', week)
        .maybeSingle(),
      db.from('cohorts').select('ordinal').eq('id', cohortId).maybeSingle(),
    ]);
    if (current.error || cohort.error) return reply({ message: '저장된 공지를 확인할 수 없습니다.' }, 503);
    const saved = current.data;
    if (!cohort.data || !saved || saved.revision !== revision || !['draft', 'failed'].includes(saved.state)) {
      return reply({ message: '공지 상태가 바뀌었습니다. 최신 공지를 다시 열어 주세요.' }, 409);
    }
    const channel = (await listSlackChannels()).find(({ id }) => id === saved.channel_id);
    if (!channel) return reply({ message: '디디를 채널에 초대한 뒤 다시 시도해 주세요.' }, 422);

    const notice = await rpc<WeeklyNotice>('claim_weekly_slack_notice', {
      ...key,
      actor,
      expected_revision: revision,
      target_channel: channel.id,
    });
    let ts: string | null = null;
    let outcome: 'sent' | 'failed' | 'unknown' = 'sent';
    try {
      ts = await postSlackMessage(
        channel.id,
        formatWeeklyNotice(cohort.data.ordinal, notice.week, notice.title, notice.body),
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
    if (error instanceof DatabaseError && error.code === '42501') {
      return reply({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
    }
    if (error instanceof DatabaseError && error.code === '40001') {
      return reply({ message: '공지 상태가 바뀌었습니다. 최신 공지를 다시 열어 주세요.' }, 409);
    }
    return reply({ message: '요청 결과를 확인할 수 없습니다. 공지 상태를 다시 조회해 주세요.' }, 503);
  }
}
