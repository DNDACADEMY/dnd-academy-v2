import { acceptsJsonMutation } from '@/app/api/request-guards';
import { canAdmin } from '@/lib/cms/permissions';
import { weeklyNoticeRequest, weeklyPeriodsRequest, type WeeklyNoticeWorkspace } from '@/lib/cms/slack-notice-contract';
import { deliverNotice, readNoticeChannels, readNoticeMembers } from '@/lib/cms/slack-notice-delivery';
import { readWeeklyNoticeWorkspace, saveNoticeDraft, saveNoticePeriods } from '@/lib/cms/slack-notice-repository';

import {
  noticeErrorResponse,
  noticeForbidden,
  noticeResponse,
  unsupportedNoticeRequest,
} from '../slack-notice-response';

export async function GET(request: Request) {
  if (!(await canAdmin('content'))) return noticeForbidden();
  const selected = Number(new URL(request.url).searchParams.get('cohort'));
  const [workspace, channels, members] = await Promise.all([
    readWeeklyNoticeWorkspace(selected),
    readNoticeChannels(),
    readNoticeMembers(),
  ]);
  if (workspace.error) {
    const message =
      workspace.error === 'cohorts' ? '기수 목록을 불러오지 못했습니다.' : '주차 공지를 불러오지 못했습니다.';
    return noticeResponse({ message }, 503);
  }
  return noticeResponse({ ...workspace, channels, members } satisfies WeeklyNoticeWorkspace);
}

export async function POST(request: Request) {
  if (!acceptsJsonMutation(request)) return unsupportedNoticeRequest();
  const actor = await canAdmin('content');
  if (!actor) return noticeForbidden();

  const body: unknown = await request.json().catch(() => null);
  const periods = weeklyPeriodsRequest.safeParse(body);
  try {
    if (periods.success) return noticeResponse({ periods: await saveNoticePeriods(actor, periods.data) });
    const input = weeklyNoticeRequest.safeParse(body);
    if (!input.success) return noticeResponse({ message: '기수, 주차와 공지 내용을 확인해 주세요.' }, 422);
    if (input.data.action === 'save') return noticeResponse({ notice: await saveNoticeDraft(actor, input.data) });
    return noticeResponse(await deliverNotice(actor, input.data));
  } catch (error) {
    return noticeErrorResponse(error, '기수, 주차 기간과 발송 시간을 확인해 주세요.', [
      '22023',
      '22007',
      '22008',
      '23503',
    ]);
  }
}
