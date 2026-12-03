import { canAdmin } from '@/lib/cms/permissions';
import { readSlackAdmissionSettings } from '@/lib/cms/slack-admissions';
import { slackAdmissionRequest } from '@/lib/cms/slack-admissions-contract';
import { listSlackChannels, postSlackMessage, slackBotConfigured, SlackBotError } from '@/lib/cms/slack-bot';
import { DatabaseError, rpc } from '@/lib/cms/supabase';

const headers = { 'Cache-Control': 'private, no-store' };

function fail(status: number, message: string) {
  return Response.json({ message }, { status, headers });
}

function forbidden() {
  return fail(403, '모집 담당 권한이 필요합니다.');
}

export async function GET() {
  const actor = await canAdmin('admissions');
  if (!actor) return forbidden();
  try {
    const settings = await readSlackAdmissionSettings(actor);
    if (!slackBotConfigured())
      return Response.json({ ...settings, connection: 'unconfigured', channels: [] }, { headers });
    try {
      return Response.json({ ...settings, connection: 'ready', channels: await listSlackChannels() }, { headers });
    } catch {
      return Response.json({ ...settings, connection: 'unavailable', channels: [] }, { headers });
    }
  } catch (error) {
    return error instanceof DatabaseError && error.code === '42501'
      ? forbidden()
      : fail(503, 'Slack 알림 설정을 불러오지 못했습니다.');
  }
}

export async function POST(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return fail(415, '요청 형식을 확인해 주세요.');
  const actor = await canAdmin('admissions');
  if (!actor) return forbidden();
  const result = slackAdmissionRequest.safeParse(await request.json().catch(() => null));
  if (!result.success) return fail(422, '채널과 알림 설정을 확인해 주세요.');
  const input = result.data;
  try {
    if (input.action === 'test' || input.enabled) {
      const channels = await listSlackChannels();
      if (!channels.some(({ id }) => id === input.channelId)) {
        return fail(422, '봇을 채널에 초대한 뒤 채널 목록을 새로 불러와 주세요.');
      }
    }
    if (input.action === 'test') {
      const allowed = await rpc<boolean>('reserve_slack_admissions_test', { actor, target_channel: input.channelId });
      if (!allowed) return fail(429, '테스트 발송은 30초 후 다시 시도해 주세요.');
      await postSlackMessage(input.channelId, 'DND 관리자에서 보낸 Slack 알림 테스트입니다.');
      return Response.json({ sent: true }, { headers });
    }
    await rpc('save_slack_admissions_setting', {
      actor,
      target_rule: input.rule,
      target_channel: input.channelId,
      active: input.enabled,
      daily_at: input.sendAt,
    });
    return Response.json({ saved: true }, { headers });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '42501') return forbidden();
    if (error instanceof DatabaseError && error.code === '55000') {
      return fail(503, '자동 발송을 예약하려면 Slack 알림 워커 설정을 확인해 주세요.');
    }
    if (error instanceof SlackBotError) {
      if (error.code === 'unconfigured') return fail(503, 'Slack 봇 연결을 확인해 주세요.');
      if (error.uncertain) return fail(502, '발송 응답을 확인하지 못했습니다. Slack 채널을 확인해 주세요.');
      return fail(502, 'Slack 요청이 실패했습니다. 봇의 채널 참여와 연결 상태를 확인해 주세요.');
    }
    return fail(503, 'Slack 알림 요청을 처리하지 못했습니다.');
  }
}
