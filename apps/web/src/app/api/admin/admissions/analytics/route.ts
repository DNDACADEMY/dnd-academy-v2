import { canAdmin } from '@/lib/cms/permissions';
import { readRecruitmentAnalytics } from '@/lib/cms/recruitment-analytics';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  if (!(await canAdmin('admissions'))) {
    return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  }
  const cohort = new URL(request.url).searchParams.get('cohort') ?? '';
  if (!/^[1-9]\d{0,4}$/.test(cohort) || Number(cohort) > 10000) {
    return Response.json({ message: '기수를 선택해 주세요.' }, { status: 422, headers });
  }
  try {
    return Response.json(await readRecruitmentAnalytics(Number(cohort)), { headers });
  } catch {
    return Response.json({ message: 'GA4 집계를 가져오지 못했습니다.' }, { status: 503, headers });
  }
}
