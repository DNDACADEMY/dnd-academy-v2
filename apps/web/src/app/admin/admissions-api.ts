import type {
  AdmissionsApplicantList,
  AdmissionsEventSelection,
  AdmissionsMutation,
  AdmissionsRequest,
  AdmissionsState,
  AdmissionsWriteResult,
} from '@/lib/cms/admissions-contract';

import { adminRequest } from './admin-request';

export async function findAdmissionResult(
  eventId: number,
  identity: Extract<AdmissionsRequest, { action: 'search' }>['identity'],
) {
  const { match } = await adminRequest<AdmissionsState>('admissions', { action: 'search', eventId, identity });
  return match;
}

export function saveAdmissionChanges(request: AdmissionsMutation) {
  return adminRequest<AdmissionsWriteResult>('admissions', request);
}

async function readSelection<T>(parameters: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/admin/admissions?${new URLSearchParams(parameters)}`, {
    cache: 'no-store',
    signal,
  });
  if (response.status === 403) throw new Error('모집 담당 권한이 필요합니다.');
  if (!response.ok) throw new Error('목록 갱신 실패');
  return response.json();
}

export function readAdmissionResult(eventId: number, applicantId: number) {
  return readSelection<AdmissionsState['match']>({
    scope: 'result',
    eventId: String(eventId),
    applicantId: String(applicantId),
  });
}

export function readAdmissionEvent(eventId: number) {
  return readSelection<AdmissionsEventSelection>({ scope: 'event', eventId: String(eventId) });
}

export function readAdmissionCohorts() {
  return readSelection<AdmissionsState['cohorts']>({ scope: 'cohorts' });
}

export function readAdmissionApplicants(cohortId: number, signal?: AbortSignal, eventId?: number) {
  return readSelection<AdmissionsApplicantList>(
    { scope: 'applicants', cohortId: String(cohortId), ...(eventId ? { eventId: String(eventId) } : {}) },
    signal,
  );
}
