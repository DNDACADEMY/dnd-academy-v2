const chunkSize = 6 * 1024 * 1024;

export type SupabaseUploadTicket = {
  provider: 'supabase';
  key: string;
  url: string;
  token: string;
  endpoint: string;
  bucket: string;
};

export async function uploadToSupabase(
  file: File,
  ticket: SupabaseUploadTicket,
  onProgress: (percent: number) => void,
  registerPause: (pause: () => void) => void,
) {
  if (file.size <= chunkSize) {
    const response = await fetch(ticket.url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
    if (!response.ok && response.status !== 409) throw new Error('파일 전송에 실패했습니다.');
    return;
  }

  const { Upload } = await import('tus-js-client');
  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint: ticket.endpoint,
      chunkSize,
      retryDelays: [0, 1000, 3000, 5000],
      headers: { 'x-signature': ticket.token },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      fingerprint: async () => `dnd-cms:${ticket.key}`,
      metadata: {
        bucketName: ticket.bucket,
        objectName: ticket.key,
        contentType: file.type,
        cacheControl: '3600',
      },
      onProgress: (done, total) => onProgress(Math.round((100 * done) / total)),
      onError: reject,
      onSuccess: () => resolve(),
    });
    let pauseRequested = false;
    registerPause(() => {
      pauseRequested = true;
      void upload
        .abort()
        .then(() => reject(new Error('전송을 일시 중지했습니다. 업로드 버튼으로 재개할 수 있습니다.')), reject);
    });
    void upload
      .findPreviousUploads()
      .then(([previous]) => {
        if (pauseRequested) return;
        if (previous) upload.resumeFromPreviousUpload(previous);
        upload.start();
      })
      .catch(reject);
  });
}
