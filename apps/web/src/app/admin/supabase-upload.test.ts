import { type SupabaseUploadTicket, uploadToSupabase } from './supabase-upload';

const tus = vi.hoisted(() => ({
  findPreviousUploads: vi.fn<() => Promise<{ uploadUrl: string }[]>>(),
  resumeFromPreviousUpload: vi.fn<(upload: { uploadUrl: string }) => void>(),
  start: vi.fn<() => void>(),
  abort: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock('tus-js-client', () => ({
  Upload: class {
    findPreviousUploads = tus.findPreviousUploads;
    resumeFromPreviousUpload = tus.resumeFromPreviousUpload;
    start = tus.start;
    abort = tus.abort;
  },
}));

const ticket: SupabaseUploadTicket = {
  provider: 'supabase',
  key: 'test-key',
  url: 'https://example.test/upload',
  endpoint: 'https://example.test/resumable',
  bucket: 'drafts',
  token: 'test-token',
};

afterEach(() => vi.unstubAllGlobals());

it('treats a conflict on a direct PUT as an earlier successful upload', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 409 }));
  vi.stubGlobal('fetch', send);
  const file = new File(['pdf'], 'test.pdf', { type: 'application/pdf' });
  const registerPause = vi.fn<(pause: () => void) => void>();

  await expect(
    uploadToSupabase(file, ticket, vi.fn<(percent: number) => void>(), registerPause),
  ).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledWith(ticket.url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: file,
  });
  expect(registerPause).not.toHaveBeenCalled();
});

it('does not start a resumable upload after pause was requested during lookup', async () => {
  const lookup = Promise.withResolvers<{ uploadUrl: string }[]>();
  tus.findPreviousUploads.mockReturnValue(lookup.promise);
  const file = new File([new Uint8Array(6 * 1024 * 1024 + 1)], 'test.pdf', { type: 'application/pdf' });
  const pauseAction = Promise.withResolvers<() => void>();
  const upload = uploadToSupabase(file, ticket, () => {}, pauseAction.resolve).catch((error: unknown) => error);
  const pause = await pauseAction.promise;

  pause();
  lookup.resolve([{ uploadUrl: 'https://example.test/previous' }]);
  expect(await upload).toMatchObject({ message: expect.stringContaining('전송을 일시 중지했습니다.') });
  expect(tus.abort).toHaveBeenCalledOnce();
  expect(tus.resumeFromPreviousUpload).not.toHaveBeenCalled();
  expect(tus.start).not.toHaveBeenCalled();
});
