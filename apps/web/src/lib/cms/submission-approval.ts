import 'server-only';
import { contentAssets } from './content';
import { previewMedia } from './media-assets';
import type { ApprovalReview, SubmissionApprovalReceipt, SubmissionInspection } from './submission-contract';
import {
  describeReview,
  planSubmissionPublication,
  type ReviewRow,
  SubmissionPlanError,
} from './submission-publication-plan';
import { DatabaseError, rpc } from './supabase';

async function readReview(actor: string, ids: string[]) {
  return rpc<ReviewRow[]>('admin_submission_review', { actor, link_ids: ids });
}

export async function inspectSubmission(actor: string, id: string): Promise<SubmissionInspection> {
  const {
    reviews: [review],
    media,
  } = await reviewApproval(actor, [id]);
  return { ...review, media };
}

export async function reviewApproval(actor: string, ids: string[]): Promise<ApprovalReview> {
  const { prepared, conflicts, confirmation } = await prepareApproval(actor, ids);
  const reviews = prepared.map(({ row, item }) => describeReview(row, item.input));
  return {
    fingerprint: confirmation,
    conflicts,
    reviews,
    media: await previewMedia(reviews.flatMap(({ draft }) => contentAssets(draft))),
  };
}

export async function prepareApproval(actor: string, ids: string[]) {
  const rows = await readReview(actor, ids);
  try {
    return planSubmissionPublication(rows);
  } catch (error) {
    if (error instanceof SubmissionPlanError) throw new DatabaseError(error.code);
    throw error;
  }
}

export async function approveSubmissions(
  actor: string,
  ids: string[],
  reviewed: string,
  acceptConflicts = false,
): Promise<SubmissionApprovalReceipt> {
  const { conflicts, confirmation, team, items } = await prepareApproval(actor, ids);
  if (reviewed !== confirmation || (conflicts.length > 0 && !acceptConflicts)) {
    throw new DatabaseError('40001');
  }
  const jobId = await rpc<string>('queue_reviewed_submission_publication', {
    actor,
    selected_team: team,
    link_ids: ids,
    fingerprint: confirmation,
    // The RPC compares the live revision, submitted revision, and edit number under lock.
    expected_versions: Object.fromEntries(
      items.map(({ linkId, expectedLive, expectedRevision, expectedEdit }) => [
        linkId,
        [expectedLive, expectedRevision, expectedEdit],
      ]),
    ),
  });
  return { jobId };
}
