import { type ContentInput, type ContentKind, detailKinds, linkKinds } from '@/lib/cms/content-contract';

import type { MediaSelection } from './media-fields';

function values(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function readDraft(
  kind: ContentKind,
  form: FormData,
  media: MediaSelection,
  projectId: number | null,
): ContentInput {
  const string = (key: string) => String(form.get(key) ?? '');
  const urls = form.getAll('link-url');
  const links = form.getAll('link-kind').flatMap((value, index) => {
    const kind = linkKinds.find((kind) => kind === value);
    const entry = urls[index];
    const url = typeof entry === 'string' ? entry.trim() : '';
    return kind && url ? [{ kind, url }] : [];
  });

  const input: ContentInput = {
    name: string('name'),
    description: string('description'),
    links,
  };
  if (kind !== 'review') {
    Object.assign(input, {
      thumbnailId: media.thumbnail?.mediaId ?? null,
      legacyThumbnail: media.thumbnail?.mediaId ? null : media.thumbnail?.legacyUrl,
      skills: form.getAll('skills').map(String),
    });
  }
  if (kind === 'project') {
    Object.assign(input, {
      title: string('title'),
      cohort: Number(string('cohort')),
      pdfId: media.pdf?.mediaId ?? null,
      legacyPdf: media.pdf?.mediaId ? null : media.pdf?.legacyUrl,
      images: media.gallery,
    });
  }
  if (kind === 'organizer') {
    Object.assign(input, {
      position: string('position'),
      author: string('author'),
      mbti: string('mbti'),
      emoji: string('emoji') || null,
      isArchived: string('activityStatus') === 'former',
      details: detailKinds.flatMap((kind) => {
        const body = string(`detail-${kind}`);
        const bodies = ['role', 'recommendation', 'interests'].includes(kind) ? [body].filter(Boolean) : values(body);
        return bodies.map((body) => ({ kind, body }));
      }),
    });
  }
  if (kind === 'review') {
    Object.assign(input, {
      position: string('position'),
      cohort: string('cohort') ? Number(string('cohort')) : null,
      projectId,
      originalProjectName: string('originalProjectName'),
    });
  }
  return input;
}
