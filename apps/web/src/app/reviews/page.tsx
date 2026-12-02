import ReviewsPage from '@/components/pages/ReviewsPage';
import { getReviewList } from '@/lib/apis/review';
import { publicPageMetadata } from '@/lib/constants/metadata';

const title = '후기 - DND';

export const metadata = publicPageMetadata(
  '/reviews',
  title,
  'DND 참가자가 남긴 개발·디자인 프로젝트 후기를 읽어보세요. 기수와 직군별 경험을 살펴보고 관련 프로젝트를 찾아볼 수 있습니다.',
);

type SearchParams = {
  position?: string | string[];
};

async function Page({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams;
  const { reviews, counts } = await getReviewList(params?.position);

  return <ReviewsPage reviews={reviews} counts={counts} />;
}

export default Page;
