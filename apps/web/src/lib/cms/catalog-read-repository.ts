import 'server-only';
import type { ProjectListCard, ReviewListCard } from '@dnd-academy/core';

import { publicMedia } from './media';
import { rpc } from './supabase';

type ProjectRow = Omit<ProjectListCard, 'thumbnail'> & {
  legacyThumbnail: string | null;
  objectKey: string | null;
};
type ReviewRow = Omit<ReviewListCard, 'links'> & {
  links: { kind: string; url: string }[];
};

export async function listPublishedProjects(flag: string | null) {
  const { cards, counts } = await rpc<{ cards: ProjectRow[]; counts: Record<string, number> }>(
    'published_project_list',
    { selected_flag: flag },
  );
  return {
    projects: cards.map(({ legacyThumbnail, objectKey, ...card }) => ({
      ...card,
      thumbnail: (objectKey && publicMedia(objectKey)) || legacyThumbnail || '',
    })),
    counts,
  };
}

export async function listPublishedReviews(position: string | null) {
  const { cards, counts } = await rpc<{ cards: ReviewRow[]; counts: Record<string, number> }>('published_review_list', {
    selected_position: position,
  });
  return {
    reviews: cards.map(({ links, ...card }) => ({
      ...card,
      links: Object.fromEntries(links.map(({ kind, url }) => [kind, url])),
    })),
    counts,
  };
}

export function listPublishedProjectIds() {
  return rpc<number[]>('published_project_ids');
}
