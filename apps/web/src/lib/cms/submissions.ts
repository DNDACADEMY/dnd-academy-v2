import 'server-only';
import { createHash, randomBytes } from 'node:crypto';

import { contentEnabled } from './content';
import type { ContentKind } from './content-contract';
import type { SubmissionHistoryFilter, SubmissionView } from './submission-contract';
import {
  readOrganizerSubmissionHistory,
  readPendingSubmissionCount,
  readSubmissionRecord,
  readSubmissionSessionCredential,
  readSubmissionWorkspace,
  searchSubmissionContent,
  type SubmissionWaitingSummary,
} from './submission-repository';
import { DatabaseError } from './supabase';

export type { SubmissionWaitingSummary };

export const submissionHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

export const submissionCookie = (id: string) => 'dnd-submission-' + id;
export const submissionToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export const submissionsEnabled = () => contentEnabled() && process.env.DND_CONTENT_SUBMISSIONS === 'enabled';

export function pendingSubmissionCount(actor: string, cohortId: number | null) {
  return readPendingSubmissionCount(actor, cohortId);
}

export function organizerSubmissionHistory(actor: string, cohort: number | null, filter: SubmissionHistoryFilter) {
  return readOrganizerSubmissionHistory(actor, cohort, filter);
}

export function submissionWorkspace(actor: string, view: Exclude<SubmissionView, 'organizers'>, cohort: number | null) {
  return readSubmissionWorkspace(actor, view, cohort);
}

export function lookupSubmissionContent(actor: string, options: { kind: ContentKind; query: string; cohort?: number }) {
  return searchSubmissionContent(actor, options);
}

export const submissionSessionCredential = (id: string, session: string) =>
  readSubmissionSessionCredential(id, tokenHash(session));

export const readSubmission = (id: string, credential: string) => readSubmissionRecord(id, credential);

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
