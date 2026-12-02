import { expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import { approveSubmissions } from '@/lib/cms/submission-approval';
import { dispatchSubmissionPublication } from '@/lib/cms/submission-publication-dispatch';
import { submissionsEnabled, tokenHash } from '@/lib/cms/submissions';
import { DatabaseError, rpc } from '@/lib/cms/supabase';

import { POST } from './route';

vi.mock('@/lib/cms/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cms/supabase')>()),
  rpc: vi.fn<typeof rpc>(),
}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/submission-approval', () => ({
  approveSubmissions: vi.fn<typeof approveSubmissions>(),
}));
vi.mock('@/lib/cms/submission-publication-dispatch', () => ({
  dispatchSubmissionPublication: vi.fn<typeof dispatchSubmissionPublication>(),
}));
vi.mock('@/lib/cms/submissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cms/submissions')>()),
  submissionsEnabled: vi.fn<typeof submissionsEnabled>(),
}));

it('returns the recorded approval job when its first queue send fails', async () => {
  const jobId = '00000000-0000-4000-8000-000000000001';
  const actor = 'content-admin';
  const linkIds = ['00000000-0000-4000-8000-000000000002'];
  const reviewedFingerprint = 'a'.repeat(64);
  const report = vi.spyOn(process.stderr, 'write').mockImplementationOnce(() => true);
  vi.mocked(submissionsEnabled).mockReturnValue(true);
  vi.mocked(canAdmin).mockResolvedValue(actor);
  vi.mocked(approveSubmissions).mockResolvedValue({ jobId });
  vi.mocked(dispatchSubmissionPublication).mockRejectedValue(new Error('Queue unavailable'));

  try {
    const response = await POST(
      new Request('https://dnd.ac/api/admin/submissions', {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', linkIds, reviewedFingerprint }),
      }),
    );

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ jobId });
    expect(approveSubmissions).toHaveBeenCalledExactlyOnceWith(actor, linkIds, reviewedFingerprint, false);
    expect(dispatchSubmissionPublication).toHaveBeenCalledExactlyOnceWith(jobId);
    expect(report).toHaveBeenCalledWith(expect.stringContaining(jobId));
  } finally {
    report.mockRestore();
  }
});

it('issues, extends and revokes a link through the existing endpoint without sending the token to the database', async () => {
  const actor = 'content-admin';
  const id = '00000000-0000-4000-8000-000000000003';
  const expiresAt = '2026-12-19T00:00:00+09:00';
  const issue = {
    kind: 'organizer',
    targetId: 0,
    label: '테스트 운영진',
    expiresAt,
    position: '개발',
    archived: false,
  };
  vi.mocked(submissionsEnabled).mockReturnValue(true);
  vi.mocked(canAdmin).mockResolvedValue(actor);
  vi.mocked(rpc).mockResolvedValueOnce({ id }).mockResolvedValueOnce({ changed: 1 }).mockResolvedValueOnce({ id });
  const post = (body: object) =>
    POST(new Request('https://dnd.ac/api/admin/submissions', { method: 'POST', body: JSON.stringify(body) }));

  const issued = await post({ action: 'issue', ...issue });
  expect(issued.status).toBe(200);
  const { path } = (await issued.json()) as { path: string };
  const [pathname, token] = path.split('#');
  expect(pathname).toBe('/submit-content/' + id);
  expect(token).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith('admin_submission_action', {
    actor,
    operation: 'issue',
    input: { ...issue, tokenHash: tokenHash(token) },
  });

  const extension = { scope: 'link', id, expiresAt };
  await expect((await post({ action: 'extend', ...extension })).json()).resolves.toEqual({ changed: 1 });
  await expect((await post({ action: 'revoke', linkId: id })).json()).resolves.toEqual({ id });
  expect(rpc).toHaveBeenCalledWith('admin_submission_action', { actor, operation: 'extend', input: extension });
  expect(rpc).toHaveBeenCalledWith('admin_submission_action', { actor, operation: 'revoke', input: { linkId: id } });
});

it('requires a fresh reviewed version before queue dispatch', async () => {
  vi.mocked(approveSubmissions).mockClear().mockRejectedValueOnce(new DatabaseError('40001'));
  vi.mocked(dispatchSubmissionPublication).mockClear();
  vi.mocked(submissionsEnabled).mockReturnValue(true);
  vi.mocked(canAdmin).mockResolvedValue('content-admin');
  const linkIds = ['00000000-0000-4000-8000-000000000002'];
  const post = (body: object) =>
    POST(
      new Request('https://dnd.ac/api/admin/submissions', {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', linkIds, ...body }),
      }),
    );
  expect((await post({})).status).toBe(409);
  expect((await post({ acceptConflicts: 'a'.repeat(64) })).status).toBe(409);
  expect(approveSubmissions).not.toHaveBeenCalled();
  const stale = await post({ reviewedFingerprint: 'a'.repeat(64) });
  expect(stale.status).toBe(409);
  await expect(stale.json()).resolves.toMatchObject({ code: 'REVIEW_REQUIRED' });
  expect(dispatchSubmissionPublication).not.toHaveBeenCalled();
});
