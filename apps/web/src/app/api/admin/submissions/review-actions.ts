import { approveSubmissions } from '@/lib/cms/submission-approval';
import type { SubmissionPublication } from '@/lib/cms/submission-contract';
import { dispatchSubmissionPublication } from '@/lib/cms/submission-publication-dispatch';
import { rpc } from '@/lib/cms/supabase';

export async function rejectSubmission(actor: string, linkId: string) {
  await rpc('reject_submission', { actor, selected_link: linkId });
  return { rejected: true };
}

export async function readSubmissionPublication(actor: string, jobId: string, redispatch: boolean) {
  const job = await rpc<SubmissionPublication | null>('read_submission_publication', {
    actor,
    selected_job: jobId,
  });
  if (redispatch && (job?.state === 'queued' || job?.state === 'processing')) {
    await dispatchSubmissionPublication(jobId);
  }
  return job;
}

export async function approveAndDispatch(actor: string, linkIds: string[], acceptConflicts?: string) {
  const approval = await approveSubmissions(actor, linkIds, acceptConflicts);
  if (approval.jobId) {
    try {
      await dispatchSubmissionPublication(approval.jobId);
    } catch {
      process.stderr.write(`Submission publication dispatch failed; pending job: ${approval.jobId}\n`);
    }
  }
  return approval;
}
