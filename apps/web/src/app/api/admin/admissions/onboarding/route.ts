import { acceptsJsonMutation } from '@/app/api/request-guards';
import { key } from '@/lib/cms/admissions-contract';
import { DatabaseError } from '@/lib/cms/db';
import {
  addInternalOnboardingMember,
  deleteOnboardingMember,
  demoteOnboardingMember,
  importInternalOnboardingMembers,
  promoteOnboardingMember,
  readOnboardingWorkspace,
  restoreOnboardingMember,
  saveOnboardingSettings,
  syncOnboardingFromEvent,
  updateInternalOnboardingMember,
  updateOnboardingMember,
  withdrawOnboardingMember,
} from '@/lib/cms/onboarding';
import {
  createOnboardingAttendanceSession,
  deleteOnboardingAttendanceSession,
  toggleOnboardingAttendance,
} from '@/lib/cms/onboarding-attendance';
import { onboardingRequest, OnboardingValidationError } from '@/lib/cms/onboarding-contract';
import { sendOnboardingEmails, sendOnboardingTestEmail } from '@/lib/cms/onboarding-mailer';
import { sendOnboardingSlackDm, syncOnboardingSlack } from '@/lib/cms/onboarding-slack';
import { canAdmin } from '@/lib/cms/permissions';
import { SlackBotError } from '@/lib/cms/slack-bot';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  const actor = await canAdmin('admissions');
  if (!actor) return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  const rawCohortId = new URL(request.url).searchParams.get('cohortId');
  const cohortId = key.safeParse(rawCohortId ? Number(rawCohortId) : undefined);
  if (!cohortId.success) return Response.json({ message: '대상 기수를 확인해 주세요.' }, { status: 422, headers });
  try {
    return Response.json(await readOnboardingWorkspace(actor, cohortId.data), { headers });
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
  const parsed = onboardingRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message;
    return Response.json({ message: issue || '입력값을 확인해 주세요.' }, { status: 422, headers });
  }

  try {
    const data = parsed.data;
    switch (data.action) {
      case 'sync-from-event':
        return Response.json(await syncOnboardingFromEvent(actor, data.cohortId, data.eventId), { headers });
      case 'save-settings':
        return Response.json(await saveOnboardingSettings(actor, data), { headers });
      case 'add-internal':
        return Response.json(await addInternalOnboardingMember(actor, data), { headers });
      case 'import-internals':
        return Response.json(await importInternalOnboardingMembers(actor, data.cohortId, data.rows), { headers });
      case 'update-internal':
        return Response.json(await updateInternalOnboardingMember(actor, data), { headers });
      case 'delete-member':
        return Response.json(await deleteOnboardingMember(actor, data.cohortId, data.memberId), { headers });
      case 'update-member':
        return Response.json(await updateOnboardingMember(actor, data), { headers });
      case 'promote':
        return Response.json(await promoteOnboardingMember(actor, data.cohortId, data.memberId), { headers });
      case 'demote':
        return Response.json(await demoteOnboardingMember(actor, data.cohortId, data.memberId), { headers });
      case 'withdraw':
        return Response.json(await withdrawOnboardingMember(actor, data.cohortId, data.memberId), { headers });
      case 'restore':
        return Response.json(await restoreOnboardingMember(actor, data.cohortId, data.memberId), { headers });
      case 'sync-slack':
        return Response.json(await syncOnboardingSlack(actor, data.cohortId), { headers });
      case 'send-test-email':
        return Response.json(await sendOnboardingTestEmail(actor, data), { headers });
      case 'send-emails':
        return Response.json(await sendOnboardingEmails(actor, data), { headers });
      case 'create-attendance-session':
        return Response.json(await createOnboardingAttendanceSession(actor, data), { headers });
      case 'delete-attendance-session':
        return Response.json(await deleteOnboardingAttendanceSession(actor, data.cohortId, data.sessionId), {
          headers,
        });
      case 'toggle-attendance':
        return Response.json(await toggleOnboardingAttendance(actor, data), { headers });
      case 'send-slack-dm':
        return Response.json(await sendOnboardingSlackDm(actor, data), { headers });
    }
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  if (error instanceof OnboardingValidationError) {
    return Response.json({ message: error.message }, { status: 422, headers });
  }
  if (error instanceof SlackBotError) {
    return Response.json(
      { message: `Slack 동기화에 실패했습니다 (${error.code}). 설정과 권한을 확인해 주세요.` },
      { status: 502, headers },
    );
  }
  const code = error instanceof DatabaseError ? error.code : '';
  if (code === '42501') return Response.json({ message: '모집 담당 권한이 필요합니다.' }, { status: 403, headers });
  if (code === '23505') {
    return Response.json({ message: '이미 등록된 인원 또는 출석부 회차입니다.' }, { status: 409, headers });
  }
  if (['P0002', '23503', '23514'].includes(code)) {
    return Response.json({ message: '대상 기수·이벤트·인원을 확인해 주세요.' }, { status: 422, headers });
  }
  return Response.json({ message: '요청을 처리하지 못했습니다.' }, { status: 503, headers });
}
