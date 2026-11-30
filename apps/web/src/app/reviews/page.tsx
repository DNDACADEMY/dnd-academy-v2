import { Metadata } from 'next';

import ReviewsPage from '@/components/pages/ReviewsPage';
import { getReviewList } from '@/lib/apis/review';
import METADATA from '@/lib/constants/metadata';
import { PUBLIC_ORIGIN } from '@/lib/constants/origin';

const title = '후기 - DND';

export const metadata: Metadata = {
  metadataBase: METADATA.metadataBase,
  title,
  openGraph: {
    title,
    url: `${PUBLIC_ORIGIN}/reviews`,
    images: METADATA.images,
  },
  twitter: {
    title,
    images: METADATA.images,
  },
};

type SearchParams = {
  position?: string | string[];
};

async function Page({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams;
  const { reviews, counts } = await getReviewList(params?.position);

  return <ReviewsPage reviews={reviews} counts={counts} />;
}

export default Page;
