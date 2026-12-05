import { acceptsJsonMutation, acceptsRequestOrigin } from '@/app/api/request-guards';
import { checkMeetingNotion } from '@/lib/cms/meeting-notion';
import { canAdmin } from '@/lib/cms/permissions';
import {
  type MeetingPanelData,
  type MeetingSettings,
  type MeetingWorkspace,
  regularMeetingSettings,
} from '@/lib/cms/regular-meeting-contract';
import { regularMeetingsConfigured } from '@/lib/cms/regular-meeting-worker';
import { listSlackMeetingMembers, readSlackMeetingMember } from '@/lib/cms/slack-bot';
import { readNoticeChannels } from '@/lib/cms/slack-notice-delivery';
import { DatabaseError, rpc } from '@/lib/cms/supabase';

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function settingsConflict(settings: MeetingSettings | null) {
  return json({ message: '다른 곳에서 정기회의 설정을 변경했습니다. 최신 설정을 확인해 주세요.', settings }, 409);
}

export async function GET() {
  const actor = await canAdmin('content');
  if (!actor) return json({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  try {
    const [workspace, channels, members] = await Promise.all([
      rpc<MeetingWorkspace>('read_regular_meetings', { actor }),
      readNoticeChannels(),
      listSlackMeetingMembers().catch(() => null),
    ]);
    return json({
      ...workspace,
      channels,
      members,
      configured: regularMeetingsConfigured(),
    } satisfies MeetingPanelData);
  } catch {
    return json({ message: '정기회의 설정을 불러오지 못했습니다.' }, 503);
  }
}

export async function POST(request: Request) {
  if (!acceptsRequestOrigin(request) || !acceptsJsonMutation(request)) {
    return json({ message: '요청 형식과 출처를 확인해 주세요.' }, 415);
  }
  const actor = await canAdmin('content');
  if (!actor) return json({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
  const setting = regularMeetingSettings.safeParse(await request.json().catch(() => null));
  if (!setting.success) return json({ message: '확인 담당자, 발송 채널과 회의 날짜를 확인해 주세요.' }, 422);
  const { revision, enabled, approver_id, channel_id, next_meeting_date, reminder_channel_id } = setting.data;

  try {
    const { settings } = await rpc<MeetingWorkspace>('read_regular_meetings', { actor });
    if ((settings?.revision ?? 0) !== revision) return settingsConflict(settings);
    if (settings?.approver_id !== approver_id && !(await readSlackMeetingMember(approver_id))) {
      return json({ message: 'Slack에서 활동 중인 확인 담당자를 선택해 주세요.' }, 422);
    }
    if (enabled) {
      if (!regularMeetingsConfigured() || !(await checkMeetingNotion())) {
        return json({ message: '운영 Notion 연결과 Slack 승인 설정을 확인해 주세요.' }, 422);
      }
      const channels = await readNoticeChannels();
      if (!channels?.some(({ id }) => id === channel_id)) {
        return json({ message: '디디가 참여 중인 발송 채널을 선택해 주세요.' }, 422);
      }
      if (reminder_channel_id && !channels.some(({ id }) => id === reminder_channel_id)) {
        return json({ message: '디디가 참여 중인 리마인더 채널을 선택해 주세요.' }, 422);
      }
    }
    const saved = await rpc<MeetingSettings | null>('save_regular_meeting_settings_if_current', {
      actor,
      expected_revision: revision,
      active: enabled,
      member_id: approver_id,
      destination: channel_id,
      selected_date: next_meeting_date ?? null,
      reminder_destination: reminder_channel_id ?? null,
    });
    if (saved) return json({ settings: saved });
    const latest = await rpc<MeetingWorkspace>('read_regular_meetings', { actor });
    return settingsConflict(latest.settings);
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '22023') {
      return json(
        { message: '확인 DM을 보낼 화요일이 지나지 않았고, 아직 확인 DM을 보내지 않은 회의 날짜를 선택해 주세요.' },
        422,
      );
    }
    return json({ message: '정기회의 설정을 저장하지 못했습니다.' }, 503);
  }
}
