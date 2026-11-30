import { expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import { approveSubmissions } from '@/lib/cms/submission-approval';
import { dispatchSubmissionPublication } from '@/lib/cms/submission-publication-dispatch';
import { submissionsEnabled } from '@/lib/cms/submissions';

import { POST } from './route';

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
  const report = vi.spyOn(process.stderr, 'write').mockImplementationOnce(() => true);
  vi.mocked(submissionsEnabled).mockReturnValue(true);
  vi.mocked(canAdmin).mockResolvedValue(actor);
  vi.mocked(approveSubmissions).mockResolvedValue({ jobId });
  vi.mocked(dispatchSubmissionPublication).mockRejectedValue(new Error('Queue unavailable'));

  try {
    const response = await POST(
      new Request('https://dnd.ac/api/admin/submissions', {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', linkIds }),
      }),
    );

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ jobId });
    expect(approveSubmissions).toHaveBeenCalledExactlyOnceWith(actor, linkIds, undefined);
    expect(dispatchSubmissionPublication).toHaveBeenCalledExactlyOnceWith(jobId);
    expect(report).toHaveBeenCalledWith(expect.stringContaining(jobId));
  } finally {
    report.mockRestore();
  }
});
