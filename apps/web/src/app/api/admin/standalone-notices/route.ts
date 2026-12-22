import { z } from 'zod';

import { acceptsJsonMutation } from '@/app/api/request-guards';
import { canAdmin } from '@/lib/cms/permissions';
import { standaloneNoticeRequest, type StandaloneNoticeWorkspace } from '@/lib/cms/slack-notice-contract';
import {
  deliverNotice,
  readNoticeChannels,
  readNoticeMembers,
  requireNoticeChannel,
} from '@/lib/cms/slack-notice-delivery';
import { readStandaloneNoticeWorkspace, saveNoticeDraft } from '@/lib/cms/slack-notice-repository';

import {
  noticeErrorResponse,
  noticeForbidden,
  noticeResponse,
  unsupportedNoticeRequest,
} from '../slack-notice-response';

export async function GET(request: Request) {
  if (!(await canAdmin('content'))) return noticeForbidden();
  const input = z.coerce.number().int().positive().safe().safeParse(new URL(request.url).searchParams.get('cohort'));
  if (!input.success) return noticeResponse({ message: '조회 기수를 확인해 주세요.' }, 422);

  try {
    const [workspace, channels, members] = await Promise.all([
      readStandaloneNoticeWorkspace(input.data),
      readNoticeChannels(),
      readNoticeMembers(),
    ]);
    if (!workspace) return noticeResponse({ message: '조회 기수를 확인해 주세요.' }, 404);
    return noticeResponse({ ...workspace, channels, members } satisfies StandaloneNoticeWorkspace);
  } catch {
    return noticeResponse({ message: '별도 공지를 불러오지 못했습니다.' }, 503);
  }
}

export async function POST(request: Request) {
  if (!acceptsJsonMutation(request)) return unsupportedNoticeRequest();
  const actor = await canAdmin('content');
  if (!actor) return noticeForbidden();
  const input = standaloneNoticeRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return noticeResponse({ message: '기수와 공지 내용을 확인해 주세요.' }, 422);

  try {
    if (input.data.action === 'save') {
      await requireNoticeChannel(input.data.channelId);
      return noticeResponse({ notice: await saveNoticeDraft(actor, input.data) });
    }
    return noticeResponse(await deliverNotice(actor, input.data));
  } catch (error) {
    return noticeErrorResponse(error, '기수와 발송 시간을 확인해 주세요.', ['22023', '23503']);
  }
}
