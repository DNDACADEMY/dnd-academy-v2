import type {
  ApprovalReview,
  SubmissionAdminRequest,
  SubmissionApprovalReceipt,
  SubmissionInspection,
  SubmissionPublication,
} from '@/lib/cms/submission-contract';

import { adminRequest } from './admin-request';

type ApprovalRequest = Required<Omit<Extract<SubmissionAdminRequest, { action: 'approve' }>, 'action'>>;

export function inspectSubmission(linkId: string) {
  return adminRequest<SubmissionInspection>('submissions', {
    action: 'inspect',
    linkId,
  } satisfies SubmissionAdminRequest);
}

export function readApprovalReview(linkIds: string[]) {
  return adminRequest<ApprovalReview>('submissions', {
    action: 'reviewApproval',
    linkIds,
  } satisfies SubmissionAdminRequest);
}

export function approveReviewedSubmissions(request: ApprovalRequest) {
  return adminRequest<SubmissionApprovalReceipt>('submissions', {
    action: 'approve',
    ...request,
  } satisfies SubmissionAdminRequest);
}

export function readSubmissionPublication(jobId: string, signal: AbortSignal) {
  return adminRequest<SubmissionPublication | null>(
    'submissions',
    { action: 'publicationStatus', jobId } satisfies SubmissionAdminRequest,
    signal,
  );
}

export function dispatchSubmissionPublication(jobId: string) {
  return adminRequest('submissions', { action: 'dispatchPublication', jobId } satisfies SubmissionAdminRequest);
}
