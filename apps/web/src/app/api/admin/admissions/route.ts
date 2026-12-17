import { acceptsJsonMutation } from '@/app/api/request-guards';
import { readAdmissions, readAdmissionsSelection, writeAdmissions } from '@/lib/cms/admissions';
import {
  admissionsRequest,
  admissionsSelection,
  MissingApplicantsError,
  type MissingApplicantRow,
} from '@/lib/cms/admissions-contract';
import { DatabaseError } from '@/lib/cms/db';
import { canAdmin } from '@/lib/cms/permissions';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  const actor = await canAdmin('admissions');
  if (!actor) return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  try {
    const parameters = new URL(request.url).searchParams;
    if (!parameters.has('scope')) return Response.json(await readAdmissions(actor), { headers });
    const selection = admissionsSelection.safeParse({
      scope: parameters.get('scope'),
      eventId: parameters.has('eventId') ? Number(parameters.get('eventId')) : undefined,
      applicantId: parameters.has('applicantId') ? Number(parameters.get('applicantId')) : undefined,
      cohortId: parameters.has('cohortId') ? Number(parameters.get('cohortId')) : undefined,
    });
    if (!selection.success) return Response.json({ message: '조회 대상을 확인해 주세요.' }, { status: 422, headers });
    return Response.json(await readAdmissionsSelection(actor, selection.data), { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  if (!acceptsJsonMutation(request)) {
    return Response.json({ message: '요청 형식을 확인해 주세요.' }, { status: 415, headers });
  }
  const actor = await canAdmin('admissions');
  if (!actor) return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  const parsed = admissionsRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ message: '입력값을 확인해 주세요.' }, { status: 422, headers });

  try {
    const result = await writeAdmissions(actor, parsed.data);
    return Response.json(result, { status: 'outcome' in result && result.outcome === 'conflict' ? 409 : 200, headers });
  } catch (error) {
    return failure(error);
  }
}

function formatMissingApplicants(missing: MissingApplicantRow[]) {
  const preview = missing
    .slice(0, 5)
    .map(({ row, name, email }) => `${row}행 ${name}(${email})`)
    .join(', ');
  const suffix = missing.length > 5 ? ` 외 ${missing.length - 5}건` : '';
  return `지원자 명단에 없는 항목이 ${missing.length}건 있어 반영하지 않았습니다: ${preview}${suffix}. 지원자 등록 탭에서 먼저 등록해 주세요.`;
}

function failure(error: unknown) {
  if (error instanceof MissingApplicantsError) {
    return Response.json(
      { code: 'MISSING_APPLICANTS', missing: error.missing, message: formatMissingApplicants(error.missing) },
      { status: 422, headers },
    );
  }
  const code = error instanceof DatabaseError ? error.code : '';
  if (code === '42501') return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  if (['P0002', '23503', '23514', '22007'].includes(code)) {
    return Response.json({ message: '대상 기수·이벤트·명단과 발표 일정을 확인해 주세요.' }, { status: 422, headers });
  }
  return Response.json({ message: '요청을 처리하지 못했습니다.' }, { status: 503, headers });
}
