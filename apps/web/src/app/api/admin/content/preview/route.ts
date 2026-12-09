import { acceptsJsonMutation } from '@/app/api/request-guards';
import { contentPreviewRequest } from '@/lib/cms/content-contract';
import { readPublishedProjectName } from '@/lib/cms/content-repository';
import { previewMedia } from '@/lib/cms/media-assets';
import { canAdmin } from '@/lib/cms/permissions';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  if (!acceptsJsonMutation(request)) {
    return Response.json({ message: '요청 형식을 확인해 주세요.' }, { status: 415, headers });
  }

  try {
    if (!(await canAdmin('content'))) {
      return Response.json({ message: '콘텐츠 담당 권한이 필요합니다.' }, { status: 403, headers });
    }
    const parsed = contentPreviewRequest.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json({ message: '연결된 미디어와 프로젝트 정보를 확인해 주세요.' }, { status: 422, headers });
    }
    const { mediaIds, projectId } = parsed.data;
    const [media, projectName] = await Promise.all([
      previewMedia(mediaIds),
      projectId === null ? null : readPublishedProjectName(projectId),
    ]);
    return Response.json({ media, projectName }, { headers });
  } catch {
    return Response.json({ message: '미리보기의 첨부 자료를 불러오지 못했습니다.' }, { status: 503, headers });
  }
}
