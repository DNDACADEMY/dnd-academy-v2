import { cookies } from 'next/headers';
import { z } from 'zod';

import { acceptsRequestOrigin, hasJsonBody } from '@/app/api/request-guards';
import { mediaRequest } from '@/lib/cms/content-contract';
import { handleMedia } from '@/lib/cms/media';
import { previewMedia } from '@/lib/cms/media-assets';
import { assertSubmissionMediaAccess, requireSubmissionLinkForMedia } from '@/lib/cms/submission-repository';
import {
  submissionCookie,
  submissionError,
  submissionHeaders,
  submissionsEnabled,
  submissionSessionCredential,
} from '@/lib/cms/submissions';
import { DatabaseError } from '@/lib/cms/supabase';

export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

async function getLink(context: Context) {
  const parsed = z.uuid().safeParse((await context.params).id);
  if (!parsed.success) throw new DatabaseError('42501');
  const token = (await cookies()).get(submissionCookie(parsed.data))?.value;
  if (!token) throw new DatabaseError('42501');
  return { selected_link: parsed.data, credential: await submissionSessionCredential(parsed.data, token) };
}

export async function POST(request: Request, context: Context) {
  if (!submissionsEnabled()) return new Response(null, { status: 404, headers: submissionHeaders });
  if (!acceptsRequestOrigin(request) || !hasJsonBody(request)) {
    return Response.json({ message: '요청 출처를 확인해 주세요.' }, { status: 403, headers: submissionHeaders });
  }
  try {
    const link = await getLink(context);
    const grant = await requireSubmissionLinkForMedia(link.selected_link, link.credential);
    const parsed = mediaRequest.safeParse(await request.json().catch(() => null));
    if (
      !parsed.success ||
      grant.kind === 'review' ||
      parsed.data.action === 'library' ||
      parsed.data.action === 'preview' ||
      (grant.kind === 'organizer' && parsed.data.action === 'upload' && parsed.data.mime !== 'image/webp')
    ) {
      throw new DatabaseError('MEDIA_INVALID');
    }
    return Response.json(await handleMedia({ submissionLinkId: link.selected_link }, parsed.data), {
      headers: submissionHeaders,
    });
  } catch (error) {
    return submissionError(error);
  }
}

export async function GET(request: Request, context: Context) {
  if (!submissionsEnabled()) return new Response(null, { status: 404, headers: submissionHeaders });
  try {
    const link = await getLink(context);
    const asset = z.uuid().safeParse(new URL(request.url).searchParams.get('asset'));
    if (!asset.success) throw new DatabaseError('MEDIA_INVALID');
    await assertSubmissionMediaAccess(link.selected_link, link.credential, asset.data);
    const [item] = await previewMedia([asset.data]);
    if (!item) throw new DatabaseError('MEDIA_INVALID');
    const range = request.headers.get('range');
    const upstream = await fetch(item.url, { headers: range ? { Range: range } : {}, cache: 'no-store' });
    if (!upstream.ok && upstream.status !== 416) throw new DatabaseError('MEDIA_INVALID');
    const headers = new Headers({
      ...submissionHeaders,
      'Content-Type': item.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return submissionError(error);
  }
}
