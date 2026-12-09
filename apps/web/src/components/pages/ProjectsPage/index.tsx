import type { ProjectListCard } from '@dnd-academy/core';
import { PageTitle } from '@dnd-academy/ui';

import Tags from '@/components/molecules/Tags';
import ProjectCards from '@/components/organisms/ProjectCards';

type Props = {
  projects: ProjectListCard[];
  counts: Record<string, number>;
};

function ProjectsPage({ projects, counts }: Props) {
  return (
    <>
      <PageTitle title="프로젝트" subTitle="개발자와 디자이너가 8주간 함께 완성한 결과물을 만나보세요." />
      <Tags paramKey="ordinal" route="/projects" tagCount={counts} />
      <ProjectCards projects={projects} />
    </>
  );
}

export default ProjectsPage;
