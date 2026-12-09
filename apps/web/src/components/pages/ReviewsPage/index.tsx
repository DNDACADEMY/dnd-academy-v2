import type { ReviewListCard } from '@dnd-academy/core';

import Tags from '@/components/molecules/Tags';
import ReviewList from '@/components/organisms/ReviewList';

type Props = {
  reviews: ReviewListCard[];
  counts: Record<string, number>;
};

function ReviewsPage({ reviews, counts }: Props) {
  return (
    <>
      <Tags paramKey="position" route="/reviews" tagCount={counts} />
      <ReviewList hasProjectLink reviews={reviews} />
    </>
  );
}

export default ReviewsPage;
