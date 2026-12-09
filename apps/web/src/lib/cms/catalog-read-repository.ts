import 'server-only';
import type { ProjectListCard, ReviewListCard } from '@dnd-academy/core';
import { sql } from 'drizzle-orm';

import { cmsDb, withDbError } from './db';
import { publicMedia } from './media-assets';

type ProjectRow = Omit<ProjectListCard, 'thumbnail'> & {
  legacyThumbnail: string | null;
  objectKey: string | null;
};
type ReviewRow = Omit<ReviewListCard, 'links'> & {
  links: { kind: string; url: string }[];
};

export async function listPublishedProjects(flag: string | null) {
  const [{ payload }] = (await withDbError(() =>
    cmsDb().execute(sql`
      with cards as (
        select project.parent_id, project.name, project.title, project.legacy_thumbnail, project.thumbnail_id,
          cohort.ordinal,
          coalesce(jsonb_agg(skill.label order by entry.ordinal) filter (where skill.id is not null), '[]'::jsonb) as skills
        from public.cohorts cohort
        join public.project_revisions project on project.cohort_id = cohort.id and project.state = 'published'
        left join public.project_revision_skills entry on entry.revision_id = project.id
        left join public.skills skill on skill.id = entry.skill_id
        where ${flag}::text is null or cohort.ordinal::text || '기' = ${flag}::text
        group by project.id, cohort.ordinal
      )
      select jsonb_build_object(
        'counts', coalesce((
          select jsonb_object_agg(cohort.ordinal::text || '기', totals.total)
          from (
            select cohort_id, count(*) as total from public.project_revisions
            where state = 'published' group by cohort_id
          ) totals join public.cohorts cohort on cohort.id = totals.cohort_id
        ), '{}'::jsonb),
        'cards', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', project.parent_id, 'flag', project.ordinal::text || '기',
            'name', project.name, 'title', project.title, 'legacyThumbnail', project.legacy_thumbnail,
            'objectKey', thumbnail.object_key, 'skill', project.skills
          ) order by project.ordinal desc, project.parent_id)
          from cards project
          left join public.media_assets thumbnail
            on thumbnail.id = project.thumbnail_id and thumbnail.bucket = 'cms-public' and thumbnail.ready
        ), '[]'::jsonb)
      ) as payload
    `),
  )) as unknown as [{ payload: { cards: ProjectRow[]; counts: Record<string, number> } }];

  return {
    projects: payload.cards.map(({ legacyThumbnail, objectKey, ...card }) => ({
      ...card,
      thumbnail: (objectKey && publicMedia(objectKey)) || legacyThumbnail || '',
    })),
    counts: payload.counts,
  };
}

export async function listPublishedReviews(position: string | null) {
  const [{ payload }] = (await withDbError(() =>
    cmsDb().execute(sql`
      with cards as (
        select review.parent_id, review.name, review.position, review.body, review.cohort_id, review.project_id,
          coalesce(jsonb_agg(jsonb_build_object('kind', link.kind, 'url', link.url) order by link.ordinal)
            filter (where link.revision_id is not null), '[]'::jsonb) as links
        from public.review_revisions review
        left join public.review_revision_links link on link.revision_id = review.id and lower(link.kind) <> 'email'
        where review.state = 'published' and (${position}::text is null or review.position = ${position}::text)
        group by review.id
      )
      select jsonb_build_object(
        'counts', coalesce((
          select jsonb_object_agg(position, total)
          from (select position, count(*) as total from public.review_revisions where state = 'published' group by position) totals
        ), '{}'::jsonb),
        'cards', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', review.parent_id, 'name', review.name, 'position', review.position, 'review', review.body,
            'projectId', project.parent_id, 'links', review.links
          ) order by cohort.ordinal desc nulls last, review.parent_id)
          from cards review
          left join public.cohorts cohort on cohort.id = review.cohort_id
          left join public.project_revisions project on project.parent_id = review.project_id and project.state = 'published'
        ), '[]'::jsonb)
      ) as payload
    `),
  )) as unknown as [{ payload: { cards: ReviewRow[]; counts: Record<string, number> } }];

  return {
    reviews: payload.cards.map(({ links, ...card }) => ({
      ...card,
      links: Object.fromEntries(links.map(({ kind, url }) => [kind, url])),
    })),
    counts: payload.counts,
  };
}

export async function listPublishedProjectIds(): Promise<number[]> {
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select project.parent_id::int as id
      from public.project_revisions project
      join public.cohorts cohort on cohort.id = project.cohort_id
      where project.state = 'published'
      order by cohort.ordinal desc, project.parent_id
    `),
  )) as unknown as { id: number }[];
  return rows.map(({ id }) => id);
}

type SitemapItem = { id: number; lastModified: string | null };

export async function readPublishedSitemapEntries() {
  const [{ payload }] = (await withDbError(() =>
    cmsDb().execute(sql`
      with changes as (
        select target,
          max(occurred_at) filter (where operation = 'publish') as published_at,
          max(occurred_at) as changed_at
        from public.admin_audit
        where operation in ('publish', 'unpublish', 'organizer.delete')
          and target ~ '^(project|organizer|review)/[0-9]+$'
        group by target
      )
      select jsonb_build_object(
        'home', (
          select max(a.occurred_at)
          from public.home_state h
          join public.admin_audit a on a.target like 'home/%->' || h.published_id::text
          where a.operation = 'home.publish'
        ),
        'projectList', (select max(changed_at) from changes where target like 'project/%'),
        'organizerList', (select max(changed_at) from changes where target like 'organizer/%'),
        'reviewList', (select max(changed_at) from changes where target like 'review/%'),
        'projects', coalesce((
          select jsonb_agg(jsonb_build_object('id', p.parent_id, 'lastModified', a.published_at) order by p.parent_id)
          from public.project_revisions p
          left join changes a on a.target = 'project/' || p.parent_id
          where p.state = 'published'
        ), '[]'::jsonb),
        'organizers', coalesce((
          select jsonb_agg(jsonb_build_object('id', o.parent_id, 'lastModified', a.published_at) order by o.parent_id)
          from public.organizer_revisions o
          left join changes a on a.target = 'organizer/' || o.parent_id
          where o.state = 'published'
        ), '[]'::jsonb)
      ) as payload
    `),
  )) as unknown as [
    {
      payload: {
        home: string | null;
        projectList: string | null;
        organizerList: string | null;
        reviewList: string | null;
        projects: SitemapItem[];
        organizers: SitemapItem[];
      };
    },
  ];
  return payload;
}
