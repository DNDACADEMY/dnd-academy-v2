import { z } from 'zod';

import {
  readApplicationCountDailyHistory,
  readApplicationCountHistory,
  readApplicationCounts,
} from '@/lib/cms/application-count-snapshots';
import { canAdmin } from '@/lib/cms/permissions';
import { DatabaseError } from '@/lib/cms/supabase';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  const actor = await canAdmin('admissions');
  if (!actor) {
    return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  }
  const params = new URL(request.url).searchParams;
  const cohort = params.get('cohort') ?? '';
  if (!/^[1-9]\d{0,4}$/.test(cohort) || Number(cohort) > 10000) {
    return Response.json({ message: '기수를 선택해 주세요.' }, { status: 422, headers });
  }

  const day = params.get('day');
  const through = params.get('through');
  const date = day ?? through;
  if ((day !== null && through !== null) || (date !== null && !z.iso.date().safeParse(date).success)) {
    return Response.json({ message: '조회 날짜를 확인해 주세요.' }, { status: 422, headers });
  }

  try {
    const ordinal = Number(cohort);
    if (day) return Response.json(await readApplicationCountHistory(actor, ordinal, day), { headers });
    if (through) return Response.json(await readApplicationCountDailyHistory(actor, ordinal, through), { headers });
    const result = await readApplicationCounts(actor, ordinal);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '42501') {
      return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
    }
    return Response.json({ message: '접수 현황을 가져오지 못했습니다.' }, { status: 503, headers });
  }
}
