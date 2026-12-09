import { PageTitle } from '@dnd-academy/ui';

import ShareAlarmSection from '@/components/organisms/ShareAlarmSection';
import OrganizersPage from '@/components/pages/OrganizersPage';
import { filterActiveOrganizers, getOrganizerCount, getOrganizerDirectory } from '@/lib/apis/organizer';
import { publicPageMetadata } from '@/lib/constants/metadata';

const title = '운영진 - DND';

export const metadata = publicPageMetadata(
  '/organizers',
  title,
  'DND의 개발·디자인·마케팅·운영 멤버와 DND에 도움을 주신 분들을 소개합니다. 프로필에서 활동과 경험을 확인할 수 있습니다.',
);

type SearchParams = {
  position: string | undefined;
};

async function Page({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams;

  const { active, former } = await getOrganizerDirectory();
  const organizers = filterActiveOrganizers(active, params?.position);

  return (
    <>
      <PageTitle title="운영진" subTitle="DND 활동을 실현하게 한 멤버들을 소개합니다." />
      <OrganizersPage organizers={organizers} former={former} organizerCount={getOrganizerCount(active)} />
      <ShareAlarmSection />
    </>
  );
}

export default Page;
