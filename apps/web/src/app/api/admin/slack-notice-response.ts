import type { z } from 'zod';

import { canAdmin } from '@/lib/cms/permissions';
import { SlackBotError } from '@/lib/cms/slack-bot';
import type { SlackNoticeTarget } from '@/lib/cms/slack-notice-contract';
import { confirmNoticeDelivery, SlackNoticeDeliveryError } from '@/lib/cms/slack-notice-delivery';
import { DatabaseError } from '@/lib/cms/supabase';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

export function noticeResponse(body: object, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

export function isNoticeJsonRequest(request: Request) {
  return (
    Boolean(request.headers.get('content-type')?.startsWith('application/json')) &&
    request.headers.get('sec-fetch-site') !== 'cross-site'
  );
}

export const noticeForbidden = () => noticeResponse({ message: '콘텐츠 담당 권한이 필요합니다.' }, 403);
export const unsupportedNoticeRequest = () => noticeResponse({ message: '요청 형식을 확인해 주세요.' }, 415);

const deliveryErrors = {
  schedule_time: { status: 422, message: '현재 이후 120일 이내의 한국시간을 선택해 주세요.' },
  load_failed: { status: 503, message: '저장된 공지를 확인할 수 없습니다.' },
  conflict: { status: 409, message: '공지 상태가 바뀌었습니다. 최신 공지를 다시 열어 주세요.' },
  cancel_deadline: { status: 422, message: '발송까지 5분 이하로 남으면 예약을 취소할 수 없습니다.' },
  channel_unavailable: { status: 422, message: '디디를 채널에 초대한 뒤 다시 시도해 주세요.' },
} as const;

export function noticeErrorResponse(error: unknown, invalidDatabaseInput: string, invalidCodes: readonly string[]) {
  if (error instanceof SlackNoticeDeliveryError) {
    const { status, message } = deliveryErrors[error.code];
    return noticeResponse({ message }, status);
  }
  if (error instanceof DatabaseError) {
    if (error.code === '42501') return noticeForbidden();
    if (error.code === '40001')
      return noticeResponse({ message: '저장된 내용이 바뀌었습니다. 다시 조회해 주세요.' }, 409);
    if (invalidCodes.includes(error.code)) return noticeResponse({ message: invalidDatabaseInput }, 422);
  }
  return noticeResponse({ message: '요청 결과를 확인할 수 없습니다. 공지 상태를 다시 조회해 주세요.' }, 503);
}

export async function checkNoticeReceipt(request: Request, schema: z.ZodType<SlackNoticeTarget>) {
  if (!isNoticeJsonRequest(request)) return noticeResponse({ notice: null }, 415);
  if (!(await canAdmin('content'))) return noticeResponse({ notice: null }, 403);
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return noticeResponse({ notice: null }, 422);

  try {
    return noticeResponse({ notice: await confirmNoticeDelivery(input.data) });
  } catch (error) {
    const retryAfter = error instanceof SlackBotError ? error.retryAfter : undefined;
    return Response.json(
      { notice: null },
      { status: 503, headers: retryAfter ? { ...privateHeaders, 'Retry-After': String(retryAfter) } : privateHeaders },
    );
  }
}
