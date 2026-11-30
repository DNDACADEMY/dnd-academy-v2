import type { z } from 'zod';

import type { grantRequest } from '@/lib/cms/submission-contract';
import { submissionToken, tokenHash } from '@/lib/cms/submissions';
import { rpc } from '@/lib/cms/supabase';

type LinkAction = Extract<z.infer<typeof grantRequest>, { action: 'teams' | 'member' | 'issue' | 'extend' | 'revoke' }>;

export async function manageSubmissionLink(actor: string, { action, ...input }: LinkAction) {
  const token = action === 'issue' ? submissionToken() : null;
  const result = await rpc<{ id?: string }>('admin_submission_action', {
    actor,
    operation: action,
    input: token ? { ...input, tokenHash: tokenHash(token) } : input,
  });
  return token ? { ...result, path: '/submit-content/' + result.id + '#' + token } : result;
}
