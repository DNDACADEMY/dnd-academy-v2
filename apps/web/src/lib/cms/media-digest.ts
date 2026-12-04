import 'server-only';
import { createHash } from 'node:crypto';

import sharp from 'sharp';

import { mediaMax } from './content-contract';
import { DatabaseError } from './supabase';

export async function digestMedia(url: string, mime: string, expectedBytes: number, verifyImage = false) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== mime) {
    throw new DatabaseError('MEDIA_INVALID');
  }
  const image: Buffer[] = [];
  const hash = createHash('sha256');
  let bytes = 0;
  let start = Buffer.alloc(0);
  let end = Buffer.alloc(0);
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    bytes += part.value.byteLength;
    if (bytes > expectedBytes || bytes > mediaMax) {
      await reader.cancel();
      throw new DatabaseError('MEDIA_INVALID');
    }
    hash.update(part.value);
    const chunk = Buffer.from(part.value);
    if (verifyImage && mime === 'image/webp') image.push(chunk);
    if (start.length < 16) start = Buffer.concat([start, chunk.subarray(0, 16 - start.length)]);
    if (mime === 'application/pdf') end = Buffer.concat([end, chunk]).subarray(-1024);
  }
  const valid =
    mime === 'image/webp'
      ? start.toString('ascii', 0, 4) === 'RIFF' &&
        start.toString('ascii', 8, 12) === 'WEBP' &&
        ['VP8 ', 'VP8L', 'VP8X'].includes(start.toString('ascii', 12, 16)) &&
        start.readUInt32LE(4) + 8 === bytes
      : start.toString('ascii', 0, 5) === '%PDF-' && /%%EOF\s*$/.test(end.toString('latin1'));
  if (!valid || bytes !== expectedBytes) throw new DatabaseError('MEDIA_INVALID');
  if (image.length) {
    try {
      await sharp(Buffer.concat(image), { limitInputPixels: 45_000_000, failOn: 'error' }).stats();
    } catch {
      throw new DatabaseError('MEDIA_INVALID');
    }
  }
  return hash.digest('hex');
}
