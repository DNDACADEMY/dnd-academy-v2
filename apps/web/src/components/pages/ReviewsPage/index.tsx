import type { ReviewListCard } from '@dnd-academy/core';
import { PageTitle } from '@dnd-academy/ui';

import Tags from '@/components/molecules/Tags';
import ReviewList from '@/components/organisms/ReviewList';

type Props = {
  reviews: ReviewListCard[];
  counts: Record<string, number>;
};

function ReviewsPage({ reviews, counts }: Props) {
  return (
    <>
      <PageTitle title="후기" subTitle="DND를 거쳐간 참가자들의 생생한 성장 이야기를 확인해 보세요." />
      <Tags paramKey="position" route="/reviews" tagCount={counts} />
      <ReviewList hasProjectLink reviews={reviews} />
    </>
  );
}

export default ReviewsPage;
