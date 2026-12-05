import 'server-only';
import { createHash, randomBytes } from 'node:crypto';

import { contentEnabled } from './content';
import type { ContentKind } from './content-contract';
import type {
  Submission,
  SubmissionContentMatch,
  SubmissionHistoryFilter,
  SubmissionOrganizerWorkspace,
  SubmissionView,
  SubmissionWorkspace,
} from './submission-contract';
import { DatabaseError, rpc } from './supabase';

export const submissionHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

export const submissionCookie = (id: string) => 'dnd-submission-' + id;
export const submissionToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export const submissionsEnabled = () => contentEnabled() && process.env.DND_CONTENT_SUBMISSIONS === 'enabled';

export type SubmissionWaitingSummary = { total: number } & Record<ContentKind, number>;

export function pendingSubmissionCount(actor: string, cohortId: number | null) {
  return rpc<SubmissionWaitingSummary>('admin_submission_waiting_summary', {
    actor,
    selected_cohort: cohortId,
  });
}

export function organizerSubmissionHistory(actor: string, cohort: number | null, filter: SubmissionHistoryFilter) {
  return rpc<SubmissionOrganizerWorkspace>('admin_organizer_submission_history', {
    actor,
    cohort_number: cohort,
    search_label: filter.label ?? null,
    search_state: filter.state ?? null,
    before_at: filter.cursor?.at ?? null,
    before_id: filter.cursor?.id ?? null,
  });
}

export function submissionWorkspace(actor: string, view: Exclude<SubmissionView, 'organizers'>, cohort: number | null) {
  return rpc<SubmissionWorkspace>('admin_submission_view', {
    actor,
    selected_view: view,
    cohort_number: cohort,
  });
}

export function lookupSubmissionContent(actor: string, options: { kind: ContentKind; query: string; cohort?: number }) {
  return rpc<SubmissionContentMatch[]>('lookup_submission_content', {
    actor,
    kind: options.kind,
    search_term: options.query,
    cohort_number: options.cohort ?? null,
  });
}

export const submissionSessionCredential = (id: string, session: string) =>
  rpc<string>('submission_session_credential', { selected_link: id, session_digest: tokenHash(session) });

export const readSubmission = (id: string, credential: string) =>
  rpc<Submission>('read_submission', { selected_link: id, credential });

export function submissionError(error: unknown) {
  const [status, message] = (() => {
    const code = error instanceof DatabaseError ? error.code : '';
    switch (code) {
      case '42501':
      case 'P0002':
        return [403, '링크가 만료되었거나 더 이상 사용할 수 없습니다. 운영진에게 문의해 주세요.'] as const;
      case '40001':
      case '23505':
        return [409, '다른 변경이 먼저 반영되었거나 이미 발급된 링크가 있습니다. 새로고침 후 확인해 주세요.'] as const;
      case '23503':
      case '23514':
      case '22023':
      case 'MEDIA_INVALID':
      case 'MEDIA_LIMIT':
        return [422, '입력값과 연결된 항목을 확인해 주세요.'] as const;
      default:
        return [503, '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'] as const;
    }
  })();
  return Response.json({ message }, { status, headers: submissionHeaders });
}
