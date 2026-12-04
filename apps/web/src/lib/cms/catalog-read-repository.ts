import 'server-only';
import type { ProjectListCard, ReviewListCard } from '@dnd-academy/core';

import { publicMedia } from './media-assets';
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

type SitemapItem = { id: number; lastModified: string | null };

export function readPublishedSitemapEntries() {
  return rpc<{
    home: string | null;
    projectList: string | null;
    organizerList: string | null;
    reviewList: string | null;
    projects: SitemapItem[];
    organizers: SitemapItem[];
  }>('published_sitemap_entries');
}
