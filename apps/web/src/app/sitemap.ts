import type { MetadataRoute } from 'next';

import { getOrganizerDirectory } from '@/lib/apis/organizer';
import { getProjectIds } from '@/lib/apis/project';
import { readPublishedSitemapEntries } from '@/lib/cms/catalog-read-repository';
import { contentEnabled } from '@/lib/cms/content';
import { DatabaseError } from '@/lib/cms/supabase';
import { PUBLIC_ORIGIN } from '@/lib/constants/origin';

export const dynamic = 'force-dynamic';

function entry(path: string, lastModified?: string | null): MetadataRoute.Sitemap[number] {
  return { url: new URL(path, PUBLIC_ORIGIN).href, ...(lastModified ? { lastModified } : {}) };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const cms = contentEnabled()
    ? await readPublishedSitemapEntries().catch((error: unknown) => {
        // Existing deployments can still publish URL-only sitemaps during a staged migration.
        if (error instanceof DatabaseError && error.code === 'PGRST202') return null;
        throw error;
      })
    : null;
  const pages = [
    entry('/', cms?.home),
    entry('/projects', cms?.projectList),
    entry('/organizers', cms?.organizerList),
    entry('/dnd/about'),
    entry('/dnd/culture'),
    entry('/reviews', cms?.reviewList),
  ];

  if (cms) {
    return [
      ...pages,
      ...cms.organizers.map(({ id, lastModified }) => entry(`/organizers/${id}`, lastModified)),
      ...cms.projects.map(({ id, lastModified }) => entry(`/projects/${id}`, lastModified)),
    ];
  }

  const [{ active, former }, projectIds] = await Promise.all([getOrganizerDirectory(), getProjectIds()]);
  return [
    ...pages,
    ...[...active, ...former].map(({ id }) => entry(`/organizers/${id}`)),
    ...projectIds.map((id) => entry(`/projects/${id}`)),
  ];
}
