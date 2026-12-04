import 'server-only';
import { randomUUID } from 'node:crypto';

import { contentAssets } from './content';
import { mediaAssets } from './media-assets';
import { publishWithMedia } from './media-publication';
import { prepareApproval } from './submission-approval';
import type { Submission, SubmissionJob } from './submission-contract';
import { DatabaseError, rpc } from './supabase';

type ClaimedJob = {
  id: string;
  actor: string;
  state: 'processing';
  fingerprint: string;
  linkIds: string[];
  assets: Record<string, string>;
};

export async function processSubmissionPublication(jobId: string | null) {
  const worker = randomUUID();
  const job = await rpc<ClaimedJob | Pick<SubmissionJob, 'state'> | null>('claim_submission_publication', {
    selected_job: jobId,
    worker,
  });
  if (!job || !('id' in job)) return job;
  const advance = (input: Record<string, unknown>) =>
    rpc<{ id: number; kind: Submission['kind'] }[] | null>('advance_submission_publication', {
      selected_job: job.id,
      worker,
      ...input,
    });
  try {
    const { items, confirmation } = await prepareApproval(job.actor, job.linkIds);
    if (confirmation !== job.fingerprint) throw new DatabaseError('40001');
    const ids = [...new Set(items.flatMap(({ input }) => contentAssets(input)))].filter((id) => !job.assets[id]);
    const assets = await mediaAssets(ids);
    const stagingId = ids.find((id) => assets.get(id)?.bucket !== 'cms-public');
    if (stagingId) {
      await publishWithMedia([stagingId], (copies) =>
        advance({
          source_asset: stagingId,
          public_asset: copies[stagingId],
        }),
      );
      return { state: 'queued' as const };
    }
    const published = await advance({ items });
    return { state: 'published' as const, published };
  } catch (error) {
    if (
      !(error instanceof DatabaseError) ||
      !['22023', '23503', '23505', '23514', '40001', '42501'].includes(error.code)
    ) {
      await rpc('release_submission_publication', { selected_job: job.id, worker });
      throw error;
    }
    await advance({ failure: true });
    return { state: 'failed' as const };
  }
}
