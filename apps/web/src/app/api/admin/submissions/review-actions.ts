import { approveSubmissions } from '@/lib/cms/submission-approval';
import { dispatchSubmissionPublication } from '@/lib/cms/submission-publication-dispatch';
import { readSubmissionPublicationRecord, rejectSubmissionRecord } from '@/lib/cms/submission-publication-repository';

export async function rejectSubmission(actor: string, linkId: string) {
  await rejectSubmissionRecord(actor, linkId);
  return { rejected: true };
}

export async function readSubmissionPublication(actor: string, jobId: string) {
  return readSubmissionPublicationRecord(actor, jobId);
}

export async function redispatchSubmissionPublication(actor: string, jobId: string) {
  const job = await readSubmissionPublication(actor, jobId);
  if (job?.state === 'queued' || job?.state === 'processing') {
    await dispatchSubmissionPublication(jobId);
  }
  return job;
}

export async function approveAndDispatch(
  actor: string,
  linkIds: string[],
  reviewedFingerprint: string,
  acceptConflicts?: boolean,
) {
  const approval = await approveSubmissions(actor, linkIds, reviewedFingerprint, acceptConflicts);
  if (approval.jobId) {
    try {
      await dispatchSubmissionPublication(approval.jobId);
    } catch {
      process.stderr.write(`Submission publication dispatch failed; pending job: ${approval.jobId}\n`);
    }
  }
  return approval;
}
