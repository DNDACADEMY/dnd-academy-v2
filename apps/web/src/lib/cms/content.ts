import 'server-only';
import type { Organizer, OrganizerCard, OrganizerDirectory, Project } from '@dnd-academy/core';
import { sql } from 'drizzle-orm';

import { type ContentKind } from './content-contract';
import { organizerPresentation } from './content-presentation';
import { readContentWorkspace, readEditableContent } from './content-repository';
import { cmsDb, withDbError } from './db';
import { publicMedia } from './media-assets';
import { projectReadRepository } from './project-read-repository';
import { createProjectReader } from './project-reader';
import { publishedContent } from './published-content-repository';

export { contentAssets } from './published-content-repository';

export const { getProject: cmsProject, getRelatedContent: cmsProjectRelated } =
  createProjectReader(projectReadRepository);

export function contentEnabled() {
  return process.env.DND_CMS_CONTENT === 'enabled';
}

export async function contentSkills() {
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`select label from public.skills order by id`),
  )) as unknown as { label: string }[];
  return rows.map(({ label }) => label).toSorted((a, b) => a.localeCompare(b, 'ko'));
}

export function editableContent(actor: string, kind: ContentKind, id?: number) {
  return readEditableContent(actor, kind, id);
}

export function contentWorkspace(actor: string, kind: ContentKind, id: number | null) {
  return readContentWorkspace(actor, kind, id);
}

export type ProjectCard = Pick<Project, 'id' | 'title' | 'thumbnail'>;

export async function cmsProjectCards(ids?: number[]): Promise<ProjectCard[]> {
  const featured = ids
    ? sql`array[${sql.join(
        ids.map((id) => sql`${id}::int`),
        sql`, `,
      )}]::int[]`
    : sql`null::int[]`;
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select p.parent_id::int as id, p.title, p.legacy_thumbnail, m.object_key
      from public.project_revisions p
      join public.cohorts c on c.id = p.cohort_id
      left join public.media_assets m on m.id = p.thumbnail_id and m.ready and m.bucket = 'cms-public'
      where p.state = 'published'
        and (${featured} is null or p.parent_id = any(${featured}))
        and (nullif(p.legacy_thumbnail, '') is not null or m.id is not null)
      order by array_position(${featured}, p.parent_id), c.ordinal desc, p.parent_id
      limit 20
    `),
  )) as unknown as { id: number; title: string; legacy_thumbnail: string | null; object_key: string | null }[];
  return rows.map(({ id, title, legacy_thumbnail, object_key }) => ({
    id,
    title,
    thumbnail: object_key ? publicMedia(object_key) : (legacy_thumbnail ?? ''),
  }));
}

export async function cmsProjectPdf(id: number) {
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select m.object_key, p.legacy_pdf
      from public.project_revisions p
      left join public.media_assets m on m.id = p.pdf_id and m.ready and m.bucket = 'cms-public'
      where p.state = 'published' and p.parent_id = ${id}
      limit 1
    `),
  )) as unknown as { object_key: string | null; legacy_pdf: string | null }[];
  const row = rows.at(0);
  return row?.object_key ? publicMedia(row.object_key) : row?.legacy_pdf;
}

export async function cmsOrganizer(id: number): Promise<Organizer | undefined> {
  const {
    rows: [row],
    media,
  } = await publishedContent('organizer', id);
  return row ? organizerPresentation(row, row.id, media) : undefined;
}

export async function cmsOrganizerDirectory(): Promise<OrganizerDirectory> {
  type DirectoryCard = Omit<OrganizerCard, 'thumbnail' | 'emoji'> & {
    legacyThumbnail: string | null;
    objectKey: string | null;
    emoji: string | null;
  };
  const [{ payload }] = (await withDbError(() =>
    cmsDb().execute(sql`
      select jsonb_build_object(
        'active', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.parent_id, 'name', o.name, 'dndPosition', o.position,
            'oneLineIntroduction', o.introduction, 'emoji', o.emoji,
            'legacyThumbnail', o.legacy_thumbnail, 'objectKey', m.object_key,
            'technicalStack', coalesce((
              select jsonb_agg(s.label order by x.ordinal) from public.organizer_revision_skills x
              join public.skills s on s.id = x.skill_id where x.revision_id = o.id
            ), '[]'::jsonb)
          ) order by o.parent_id)
          from public.organizer_revisions o
          left join public.media_assets m on m.id = o.thumbnail_id and m.bucket = 'cms-public'
            and m.ready and not m.publication_pending
          where o.state = 'published' and o.activity_status = 'active'
        ), '[]'::jsonb),
        'former', coalesce((
          select jsonb_agg(jsonb_build_object('id', o.parent_id, 'name', o.name) order by o.parent_id)
          from public.organizer_revisions o
          where o.state = 'published' and o.activity_status = 'former'
        ), '[]'::jsonb)
      ) as payload
    `),
  )) as unknown as [{ payload: { active: DirectoryCard[]; former: OrganizerDirectory['former'] } }];
  return {
    former: payload.former,
    active: payload.active.map(({ objectKey, legacyThumbnail, emoji, ...card }) => ({
      ...card,
      thumbnail: objectKey ? publicMedia(objectKey) : (legacyThumbnail ?? undefined),
      emoji: emoji ?? undefined,
    })),
  };
}
