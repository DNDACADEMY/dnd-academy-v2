import { PageTitle } from '@dnd-academy/ui';
import { Metadata } from 'next';

import ShareAlarmSection from '@/components/organisms/ShareAlarmSection';
import ProjectsPage from '@/components/pages/ProjectsPage';
import { getProjectList } from '@/lib/apis/project';
import METADATA from '@/lib/constants/metadata';
import { PUBLIC_ORIGIN } from '@/lib/constants/origin';

const title = '프로젝트 - DND';

export const metadata: Metadata = {
  metadataBase: METADATA.metadataBase,
  title,
  openGraph: {
    title,
    url: `${PUBLIC_ORIGIN}/projects`,
    images: METADATA.images,
  },
  twitter: {
    title,
    images: METADATA.images,
  },
};

type SearchParams = {
  ordinal?: string | string[];
};

async function Page({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams;
  const { projects, counts } = await getProjectList(params?.ordinal);

  return (
    <>
      <PageTitle title="프로젝트" subTitle="참가자들의 다양한 프로젝트를 확인해 보세요!" />
      <ProjectsPage projects={projects} counts={counts} />
      <ShareAlarmSection />
    </>
  );
}

export default Page;
