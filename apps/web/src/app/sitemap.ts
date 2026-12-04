import type { MetadataRoute } from 'next';

import { getOrganizerDirectory } from '@/lib/apis/organizer';
import { getProjectIds } from '@/lib/apis/project';
import { readPublishedSitemapEntries } from '@/lib/cms/catalog-read-repository';
import { contentEnabled } from '@/lib/cms/content';
import { DatabaseError } from '@/lib/cms/supabase';
import { PUBLIC_ORIGIN } from '@/lib/constants/origin';
import { isPublicContentId } from '@/lib/public-content-id';

export const dynamic = 'force-dynamic';

type Detail = { id: number; lastModified?: string | null };

function entry(path: string, lastModified?: string | null) {
  const date = lastModified ? new Date(lastModified) : undefined;
  return {
    url: new URL(path, PUBLIC_ORIGIN).href,
    ...(date && Number.isFinite(date.getTime()) ? { lastModified: date.toISOString() } : {}),
  };
}

function details(section: 'organizers' | 'projects', records: Detail[]): MetadataRoute.Sitemap {
  const byId = new Map<number, ReturnType<typeof entry>>();
  for (const { id, lastModified } of records) {
    if (!isPublicContentId(id)) continue;
    const candidate = entry(`/${section}/${id}`, lastModified);
    const previous = byId.get(id);
    if (!previous || (candidate.lastModified && candidate.lastModified > (previous.lastModified ?? ''))) {
      byId.set(id, candidate);
    }
  }
  return [...byId.values()];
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
    return [...pages, ...details('organizers', cms.organizers), ...details('projects', cms.projects)];
  }

  const [{ active, former }, projectIds] = await Promise.all([getOrganizerDirectory(), getProjectIds()]);
  return [
    ...pages,
    ...details('organizers', [...active, ...former]),
    ...details(
      'projects',
      projectIds.map((id) => ({ id })),
    ),
  ];
}
