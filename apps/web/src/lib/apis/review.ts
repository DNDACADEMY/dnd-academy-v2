import type { Review } from '@dnd-academy/core';

import reviewsData from '@/lib/assets/data/reviews.json';
import { listPublishedReviews } from '@/lib/cms/catalog-read-repository';
import { contentEnabled } from '@/lib/cms/content';
import { sortFlagsDescending } from '@/utils';

const legacyReviews = reviewsData as Review[];

let sortedLegacyReviews: Review[] | undefined;
function getSortedLegacyReviews() {
  return (sortedLegacyReviews ??= legacyReviews.toSorted((a, b) => sortFlagsDescending(a.flag, b.flag)));
}

export async function getReviewList(position?: string | string[]) {
  const filter = !position || position === 'all' ? null : typeof position === 'string' ? position : '';
  if (contentEnabled()) return listPublishedReviews(filter);

  const counts: Record<string, number> = {};
  for (const { position } of legacyReviews) counts[position] = (counts[position] ?? 0) + 1;
  return {
    reviews: getSortedLegacyReviews()
      .filter((review) => filter === null || (typeof position === 'string' && review.position === filter))
      .map(({ id, name, position, review, projectId, links }) => ({
        id,
        name,
        position,
        review,
        projectId,
        links: Object.fromEntries(Object.entries(links).filter(([kind]) => kind.toLowerCase() !== 'email')),
      })),
    counts,
  };
}

export function getLegacyProjectReviews(projectId: number) {
  return getSortedLegacyReviews().filter((review) => review.projectId === projectId);
}
