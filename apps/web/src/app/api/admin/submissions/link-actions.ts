import type { z } from 'zod';

import type { grantRequest } from '@/lib/cms/submission-contract';
import { runAdminSubmissionAction } from '@/lib/cms/submission-repository';
import { submissionToken, tokenHash } from '@/lib/cms/submissions';

type LinkAction = Extract<z.infer<typeof grantRequest>, { action: 'teams' | 'member' | 'issue' | 'extend' | 'revoke' }>;

export async function manageSubmissionLink(actor: string, { action, ...input }: LinkAction) {
  const token = action === 'issue' ? submissionToken() : null;
  const result = await runAdminSubmissionAction(
    actor,
    action,
    token ? { ...input, tokenHash: tokenHash(token) } : input,
  );
  return token && 'id' in result ? { ...result, path: '/submit-content/' + result.id + '#' + token } : result;
}
