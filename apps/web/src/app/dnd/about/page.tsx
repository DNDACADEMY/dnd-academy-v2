import AboutPage from '@/components/pages/AboutPage';
import { publicPageMetadata } from '@/lib/constants/metadata';

const title = '소개 - DND';

export const metadata = publicPageMetadata(
  '/dnd/about',
  title,
  'DND는 개발자와 디자이너가 팀을 이루어 8주 동안 사이드 프로젝트를 만드는 IT 연합 동아리입니다. 활동 방식과 지원 내용을 소개합니다.',
);

function Page() {
  return <AboutPage />;
}

export default Page;
