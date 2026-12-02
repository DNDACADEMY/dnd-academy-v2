import CulturePage from '@/components/pages/CulturePage';
import { publicPageMetadata } from '@/lib/constants/metadata';

const title = '문화 - DND';

export const metadata = publicPageMetadata(
  '/dnd/culture',
  title,
  'DND가 함께 일하는 방식과 활동 문화를 소개합니다. 구성원이 서로 존중하며 협업하기 위한 행동 원칙을 확인하세요.',
);

function Page() {
  return <CulturePage />;
}

export default Page;
