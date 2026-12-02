import { readPublicRecruitment } from '@/lib/cms/recruitment';

const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  try {
    return Response.json({ settings: await readPublicRecruitment() }, { headers });
  } catch {
    return Response.json({ message: '모집 버튼 설정을 불러오지 못했습니다.' }, { status: 503, headers });
  }
}
