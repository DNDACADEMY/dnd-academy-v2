import { timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

export const workerHourRequest = z.object({ hourAt: z.iso.datetime({ offset: true }) });

export function hasWorkerCredential(request: Request, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
