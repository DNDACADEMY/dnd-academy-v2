import { readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { canAdmin } from '@/lib/cms/permissions';
import { DatabaseError } from '@/lib/cms/supabase';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  const actor = await canAdmin('admissions');
  if (!actor) {
    return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  }
  const cohort = new URL(request.url).searchParams.get('cohort') ?? '';
  if (!/^[1-9]\d{0,4}$/.test(cohort) || Number(cohort) > 10000) {
    return Response.json({ message: '기수를 선택해 주세요.' }, { status: 422, headers });
  }

  try {
    return Response.json(await readApplicationCounts(actor, Number(cohort)), { headers });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '42501') {
      return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
    }
    return Response.json({ message: '접수 현황을 가져오지 못했습니다.' }, { status: 503, headers });
  }
}
