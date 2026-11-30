import type { ProjectListCard } from '@dnd-academy/core';

import Tags from '@/components/molecules/Tags';
import ProjectCards from '@/components/organisms/ProjectCards';

type Props = {
  projects: ProjectListCard[];
  counts: Record<string, number>;
};

function ProjectsPage({ projects, counts }: Props) {
  return (
    <>
      <Tags paramKey="ordinal" route="/projects" tagCount={counts} />
      <ProjectCards projects={projects} />
    </>
  );
}

export default ProjectsPage;
