import { api, type FAQ } from '@dnd-academy/core';

import HomePage from '@/components/pages/HomePage';
import { getApplicantCount, getEventStatus } from '@/lib/apis/event';
import { contentEnabled } from '@/lib/cms/content';
import { homePresentation, publishedHome } from '@/lib/cms/home';
import { readPublicRecruitment } from '@/lib/cms/recruitment';
import { publicPageMetadata, SITE_TITLE } from '@/lib/constants/metadata';

export const metadata = publicPageMetadata(
  '/',
  SITE_TITLE,
  'DND는 개발자와 디자이너가 팀을 이루어 8주 동안 사이드 프로젝트를 만드는 IT 연합 동아리입니다. 모집 일정과 활동 방식, 참가 프로젝트를 확인하세요.',
);

type ParamsKey = 'tab';

type Props = {
  searchParams: Promise<Record<ParamsKey, string | undefined>>;
};

async function Home({ searchParams }: Props) {
  const [params, published, recruitment] = await Promise.all([
    searchParams,
    contentEnabled() ? publishedHome() : null,
    readPublicRecruitment().catch(() => undefined),
  ]);
  const home = published ? await homePresentation(published) : undefined;
  const faqData =
    home?.faqs ??
    (process.env.NEXT_PUBLIC_VERCEL_BLOB_HOST
      ? await api<FAQ[]>({
          url: '/faq.json',
          type: 'blob',
        }).catch(() => [])
      : []);

  const eventStatus = getEventStatus();
  const applicantCount = getApplicantCount();

  return (
    <HomePage
      tab={params.tab}
      eventStatus={eventStatus}
      recruitment={recruitment}
      faqItems={faqData}
      content={home}
      applicantTotalCount={applicantCount.total}
    />
  );
}

export default Home;
