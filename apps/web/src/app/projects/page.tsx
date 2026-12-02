import { PageTitle } from '@dnd-academy/ui';

import ShareAlarmSection from '@/components/organisms/ShareAlarmSection';
import ProjectsPage from '@/components/pages/ProjectsPage';
import { getProjectList } from '@/lib/apis/project';
import { publicPageMetadata } from '@/lib/constants/metadata';

const title = '프로젝트 - DND';

export const metadata = publicPageMetadata(
  '/projects',
  title,
  'DND 개발자와 디자이너가 기수별로 만든 사이드 프로젝트를 둘러보세요. 프로젝트 소개와 기술 스택, 참여 후기를 확인할 수 있습니다.',
);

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
