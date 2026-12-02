import { canAdmin } from '@/lib/cms/permissions';
import { inspectSubmission, reviewApproval } from '@/lib/cms/submission-approval';
import { grantRequest } from '@/lib/cms/submission-contract';
import { lookupSubmissionContent, submissionError, submissionHeaders, submissionsEnabled } from '@/lib/cms/submissions';
import { DatabaseError } from '@/lib/cms/supabase';

import { manageSubmissionLink } from './link-actions';
import {
  approveAndDispatch,
  readSubmissionPublication,
  redispatchSubmissionPublication,
  rejectSubmission,
} from './review-actions';

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!submissionsEnabled()) return new Response(null, { status: 404, headers: submissionHeaders });
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ message: '요청 출처를 확인해 주세요.' }, { status: 403, headers: submissionHeaders });
  }
  try {
    const actor = await canAdmin('content');
    if (!actor)
      return Response.json({ message: '콘텐츠 담당 권한이 필요합니다.' }, { status: 403, headers: submissionHeaders });
    const parsed = grantRequest.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return Response.json({ message: '입력값을 확인해 주세요.' }, { status: 422, headers: submissionHeaders });
    const input = parsed.data;
    const options = { headers: submissionHeaders };
    switch (input.action) {
      case 'inspect':
        return Response.json(await inspectSubmission(actor, input.linkId), options);
      case 'reject':
        return Response.json(await rejectSubmission(actor, input.linkId), options);
      case 'publicationStatus':
        return Response.json(await readSubmissionPublication(actor, input.jobId), options);
      case 'dispatchPublication':
        return Response.json(await redispatchSubmissionPublication(actor, input.jobId), options);
      case 'reviewApproval':
        return Response.json(await reviewApproval(actor, input.linkIds), options);
      case 'approve': {
        if (!input.reviewedFingerprint) return reviewRequired(submissionHeaders);
        try {
          const approval = await approveAndDispatch(
            actor,
            input.linkIds,
            input.reviewedFingerprint,
            input.acceptConflicts === true,
          );
          return Response.json(approval, { ...options, status: 202 });
        } catch (error) {
          if (error instanceof DatabaseError && error.code === '40001') return reviewRequired(submissionHeaders);
          throw error;
        }
      }
      case 'lookup':
        return Response.json(await lookupSubmissionContent(actor, input), options);
      case 'teams':
      case 'member':
      case 'issue':
      case 'extend':
      case 'revoke':
        return Response.json(await manageSubmissionLink(actor, input), options);
    }
  } catch (error) {
    return submissionError(error);
  }
}

function reviewRequired(headers: HeadersInit) {
  return Response.json(
    { code: 'REVIEW_REQUIRED', message: '검토한 게시안과 현재 상태가 다릅니다. 변경 사항을 다시 확인해 주세요.' },
    { status: 409, headers },
  );
}
