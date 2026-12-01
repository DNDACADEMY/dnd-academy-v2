import { z } from 'zod';

import { prepareApplicationCountBackfill, saveApplicationCountBackfill } from '@/lib/cms/application-count-backfill';
import { canAdmin } from '@/lib/cms/permissions';
import { DatabaseError } from '@/lib/cms/supabase';

export const maxDuration = 60;

const inputs = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), ordinal: z.number().int().min(1).max(10000) }),
  z.object({
    action: z.literal('apply'),
    ordinal: z.number().int().min(1).max(10000),
    receipt: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
const headers = { 'Cache-Control': 'private, no-store' };
const failure = (status: number, message: string) => Response.json({ message }, { headers, status });

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return failure(403, '요청 출처를 확인해 주세요.');
  }
  const actor = await canAdmin('admissions');
  if (!actor) return failure(403, '모집 담당 권한이 필요합니다.');
  const parsed = inputs.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure(422, '기수와 요청값을 확인해 주세요.');

  try {
    const input = parsed.data;
    const prepared = await prepareApplicationCountBackfill(actor, input.ordinal);
    if (!prepared) return failure(422, '선택한 기수의 모집 일정과 두 응답 시트 연결을 확인해 주세요.');
    if (input.action === 'preview') return Response.json(prepared.preview, { headers });
    if (!prepared.missing.length) return Response.json({ saved: 0 }, { headers });
    if (input.receipt !== prepared.preview.receipt)
      return failure(409, '집계 기준이 바뀌었습니다. 미리보기를 다시 확인해 주세요.');
    const saved = await saveApplicationCountBackfill(actor, prepared);
    return Response.json({ saved }, { headers });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '42501') return failure(403, '모집 담당 권한이 필요합니다.');
    if (error instanceof DatabaseError && error.code === '40001')
      return failure(409, '모집 일정이 바뀌었습니다. 미리보기를 다시 확인해 주세요.');
    return failure(503, '응답 시트의 권한과 접수 시각 형식을 확인해 주세요.');
  }
}
