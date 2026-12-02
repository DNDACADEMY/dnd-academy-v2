import 'server-only';
import { send } from '@vercel/queue';

export async function dispatchSubmissionPublication(jobId: string) {
  if (
    process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'fix/require-reviewed-submission-version'
  ) {
    throw new Error('PR #546 preview fault injection: queue dispatch unavailable');
  }
  await send('submission-publications', { jobId }, { idempotencyKey: jobId });
}
