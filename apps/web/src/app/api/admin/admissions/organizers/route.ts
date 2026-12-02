import { readOrganizerApplications } from '@/lib/cms/organizer-applications';
import { canAdmin } from '@/lib/cms/permissions';
import { DatabaseError } from '@/lib/cms/supabase';

const headers = { 'Cache-Control': 'private, no-store' };
const denied = () => Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });

export async function GET(request: Request) {
  try {
    const actor = await canAdmin('admissions');
    if (!actor) return denied();
    const page = new URL(request.url).searchParams.get('page') ?? '1';
    if (!/^[1-9]\d{0,5}$/.test(page)) {
      return Response.json({ message: '페이지를 확인해 주세요.' }, { status: 422, headers });
    }
    return Response.json(await readOrganizerApplications(actor, Number(page)), { headers });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '42501') return denied();
    return Response.json({ message: '운영진 지원현황을 가져오지 못했습니다.' }, { status: 503, headers });
  }
}
