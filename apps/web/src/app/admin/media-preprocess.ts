'use client';

export const MAX_IMAGE_DIMENSION = 1600;
export const WEBP_RECOMPRESS_THRESHOLD_BYTES = 500 * 1024;

export function isAnimatedWebp(bytes: Uint8Array) {
  // RIFF....WEBPVP8X header with animation flag (bit 1 of byte 20)
  if (bytes.byteLength < 21) return false;
  const isVp8x = bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58;
  return isVp8x && Boolean(bytes[20] & 0x02);
}

export function isAnimatedPng(buffer: ArrayBuffer) {
  const bytes = new DataView(buffer);
  for (let offset = 8; offset + 12 <= bytes.byteLength; offset += bytes.getUint32(offset) + 12) {
    const chunk = bytes.getUint32(offset + 4);
    if (chunk === 0x6163544c) return true; // acTL
    if (chunk === 0x49444154) break; // IDAT
  }
  return false;
}

export function computeResizedDimensions(width: number, height: number, maxDimension = MAX_IMAGE_DIMENSION) {
  const longest = Math.max(width, height);
  if (longest <= maxDimension || longest <= 0) {
    return { width, height, resized: false };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

export async function toWebp(file: File, quality: number) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('PNG·JPEG·WebP 이미지를 선택해 주세요.');
  }
  if (file.type === 'image/png' && isAnimatedPng(await file.arrayBuffer())) {
    throw new Error('애니메이션은 프레임이 보존된 WebP로 선택해 주세요.');
  }
  if (file.type === 'image/webp' && isAnimatedWebp(new Uint8Array(await file.slice(0, 32).arrayBuffer()))) {
    return file;
  }

  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height, resized } = computeResizedDimensions(bitmap.width, bitmap.height);
    if (file.type === 'image/webp' && !resized && file.size <= WEBP_RECOMPRESS_THRESHOLD_BYTES) {
      return file;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('이미지를 변환할 수 없습니다.');
    context.drawImage(bitmap, 0, 0, width, height);

    let output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (output?.type !== 'image/webp') {
      const { default: encode } = await import('@jsquash/webp/encode');
      output = new Blob([await encode(context.getImageData(0, 0, width, height), { quality: quality * 100 })], {
        type: 'image/webp',
      });
    }
    if (file.type === 'image/webp' && output.size >= file.size) return file;
    return new File([output], file.name.replace(/\.[^.]+$/, '.webp'), { type: 'image/webp' });
  } finally {
    bitmap.close();
  }
}

export async function pdfFingerprint(file: File, signal: AbortSignal) {
  const { pdfjs } = await import('react-pdf');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const worker = pdfjs.getDocument({ data, isEvalSupported: false });
  let destruction: Promise<void> | undefined;
  const destroy = () => (destruction ??= worker.destroy());
  const stop = () => {
    void destroy().catch(() => undefined);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const document = await worker.promise;
    const pages = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const text = await page.getTextContent();
      const annotations = await page.getAnnotations();
      pages.push({
        text: text.items
          .flatMap((item) => ('str' in item ? [item.str] : []))
          .join('')
          .normalize('NFC')
          .replace(/\s+/g, ''),
        links: (
          await Promise.all(
            annotations
              .filter((annotation) => annotation.subtype === 'Link')
              .map(async ({ unsafeUrl, url, dest }) => {
                const destination = typeof dest === 'string' ? await document.getDestination(dest) : dest;
                const [target, ...position] = Array.isArray(destination) ? destination : [];
                const pageIndex = target && typeof target === 'object' ? await document.getPageIndex(target) : target;
                return JSON.stringify([unsafeUrl ?? url ?? null, pageIndex ?? null, position]);
              }),
          )
        ).sort(),
      });
      page.cleanup();
    }
    return JSON.stringify(pages);
  } finally {
    signal.removeEventListener('abort', stop);
    await destroy();
  }
}
