import type { Project } from '@dnd-academy/core';

import projectsData from '@/lib/assets/data/projects.json';
import { listPublishedProjectIds, listPublishedProjects } from '@/lib/cms/catalog-read-repository';
import { cmsProject, cmsProjectCards, cmsProjectPdf, cmsProjectRelated, contentEnabled } from '@/lib/cms/content';
import { sortFlagsDescending } from '@/utils';

import { getLegacyProjectReviews } from './review';

const legacyProjects = projectsData as Project[];

let sortedLegacyProjects: Project[] | undefined;
function getSortedLegacyProjects() {
  return (sortedLegacyProjects ??= legacyProjects.toSorted((a, b) => sortFlagsDescending(a.flag, b.flag)));
}

export async function getProjectList(ordinal?: string | string[]) {
  const filter = !ordinal || ordinal === 'all' ? null : typeof ordinal === 'string' ? ordinal : '';
  if (contentEnabled()) return listPublishedProjects(filter);

  const counts: Record<string, number> = {};
  for (const { flag } of legacyProjects) counts[flag] = (counts[flag] ?? 0) + 1;
  return {
    projects: getSortedLegacyProjects()
      .filter(({ flag }) => filter === null || (typeof ordinal === 'string' && flag === filter))
      .map(({ id, flag, name, title, thumbnail, skill }) => ({ id, flag, name, title, thumbnail, skill })),
    counts,
  };
}

export async function getProjectIds() {
  if (contentEnabled()) return listPublishedProjectIds();
  return getSortedLegacyProjects().map(({ id }) => id);
}

function validProjectId(id: number) {
  return Number.isInteger(id) && id >= 0 && id <= 2147483647;
}

export async function getProject({ id }: { id: number }) {
  if (!validProjectId(id)) return;
  return contentEnabled() ? cmsProject(id) : legacyProjects.find((project) => project.id === id);
}

export async function getProjectPdf({ id }: { id: number }) {
  if (!validProjectId(id)) return;
  return contentEnabled() ? cmsProjectPdf(id) : legacyProjects.find((project) => project.id === id)?.pdf;
}

export async function getProjectRelated(project: Pick<Project, 'id' | 'name' | 'flag'>) {
  if (contentEnabled()) return cmsProjectRelated(project);
  return {
    projects: getSortedLegacyProjects().filter(
      ({ id, flag }) => id !== project.id && (!project.flag || flag === project.flag),
    ),
    reviews: getLegacyProjectReviews(project.id),
  };
}

export async function getProjectCards(ids?: number[]) {
  if (contentEnabled()) return cmsProjectCards(ids);
  const eligible = getSortedLegacyProjects().filter(({ thumbnail }) => thumbnail);
  if (!ids) return eligible.slice(0, 20);
  const byId = new Map(eligible.map((project) => [project.id, project]));
  return ids.flatMap((id) => byId.get(id) ?? []).slice(0, 20);
}
