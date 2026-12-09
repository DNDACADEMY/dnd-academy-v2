import 'server-only';
import type { Organizer, OrganizerCard, OrganizerDirectory, Project } from '@dnd-academy/core';
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';

import { type ContentKind } from './content-contract';
import { organizerPresentation } from './content-presentation';
import { readContentWorkspace, readEditableContent } from './content-repository';
import { cmsDb, withDbError } from './db';
import { publicBucket, publicMedia } from './media-assets';
import { projectReadRepository } from './project-read-repository';
import { createProjectReader } from './project-reader';
import { publishedContent } from './published-content-repository';
import {
  cohorts,
  mediaAssetsTable,
  organizerRevisions,
  organizerRevisionSkills,
  projectRevisionsFull,
  skills,
} from './schema';

export { contentAssets } from './published-content-repository';

export const { getProject: cmsProject, getRelatedContent: cmsProjectRelated } =
  createProjectReader(projectReadRepository);

export function contentEnabled() {
  return process.env.DND_CMS_CONTENT === 'enabled';
}

export async function contentSkills() {
  const rows = await withDbError(() => cmsDb().select({ label: skills.label }).from(skills).orderBy(asc(skills.id)));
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
  const rows = await withDbError(() =>
    cmsDb()
      .select({
        id: projectRevisionsFull.parentId,
        title: projectRevisionsFull.title,
        legacyThumbnail: projectRevisionsFull.legacyThumbnail,
        objectKey: mediaAssetsTable.objectKey,
        ordinal: cohorts.ordinal,
      })
      .from(projectRevisionsFull)
      .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
      .leftJoin(
        mediaAssetsTable,
        and(
          eq(mediaAssetsTable.id, projectRevisionsFull.thumbnailId),
          eq(mediaAssetsTable.ready, true),
          eq(mediaAssetsTable.bucket, publicBucket),
        ),
      )
      .where(
        and(
          eq(projectRevisionsFull.state, 'published'),
          ids ? inArray(projectRevisionsFull.parentId, ids.length ? ids : [-1]) : undefined,
          or(sql`nullif(${projectRevisionsFull.legacyThumbnail}, '') is not null`, isNotNull(mediaAssetsTable.id)),
        ),
      )
      .orderBy(desc(cohorts.ordinal), asc(projectRevisionsFull.parentId)),
  );

  const sorted = ids
    ? [...rows].sort((a, b) => {
        const ai = ids.indexOf(a.id);
        const bi = ids.indexOf(b.id);
        if (ai !== bi) return (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) - (bi === -1 ? Number.MAX_SAFE_INTEGER : bi);
        return b.ordinal !== a.ordinal ? b.ordinal - a.ordinal : a.id - b.id;
      })
    : rows;

  return sorted.slice(0, 20).map(({ id, title, legacyThumbnail, objectKey }) => ({
    id,
    title,
    thumbnail: objectKey ? publicMedia(objectKey) : (legacyThumbnail ?? ''),
  }));
}

export async function cmsProjectPdf(id: number) {
  const rows = await withDbError(() =>
    cmsDb()
      .select({ objectKey: mediaAssetsTable.objectKey, legacyPdf: projectRevisionsFull.legacyPdf })
      .from(projectRevisionsFull)
      .leftJoin(
        mediaAssetsTable,
        and(
          eq(mediaAssetsTable.id, projectRevisionsFull.pdfId),
          eq(mediaAssetsTable.ready, true),
          eq(mediaAssetsTable.bucket, publicBucket),
        ),
      )
      .where(and(eq(projectRevisionsFull.state, 'published'), eq(projectRevisionsFull.parentId, id)))
      .limit(1),
  );
  const row = rows.at(0);
  return row?.objectKey ? publicMedia(row.objectKey) : row?.legacyPdf;
}

export async function cmsOrganizer(id: number): Promise<Organizer | undefined> {
  const {
    rows: [row],
    media,
  } = await publishedContent('organizer', id);
  return row ? organizerPresentation(row, row.id, media) : undefined;
}

export async function cmsOrganizerDirectory(): Promise<OrganizerDirectory> {
  const db = cmsDb();
  const [activeRows, formerRows] = await withDbError(() =>
    Promise.all([
      db
        .select({
          revisionId: organizerRevisions.id,
          id: organizerRevisions.parentId,
          name: organizerRevisions.name,
          dndPosition: organizerRevisions.position,
          oneLineIntroduction: organizerRevisions.introduction,
          emoji: organizerRevisions.emoji,
          legacyThumbnail: organizerRevisions.legacyThumbnail,
          objectKey: mediaAssetsTable.objectKey,
        })
        .from(organizerRevisions)
        .leftJoin(
          mediaAssetsTable,
          and(
            eq(mediaAssetsTable.id, organizerRevisions.thumbnailId),
            eq(mediaAssetsTable.bucket, publicBucket),
            eq(mediaAssetsTable.ready, true),
            eq(mediaAssetsTable.publicationPending, false),
          ),
        )
        .where(and(eq(organizerRevisions.state, 'published'), eq(organizerRevisions.activityStatus, 'active')))
        .orderBy(asc(organizerRevisions.parentId)),
      db
        .select({ id: organizerRevisions.parentId, name: organizerRevisions.name })
        .from(organizerRevisions)
        .where(and(eq(organizerRevisions.state, 'published'), eq(organizerRevisions.activityStatus, 'former')))
        .orderBy(asc(organizerRevisions.parentId)),
    ]),
  );

  const activeRevIds = activeRows.map((r) => r.revisionId);
  const skillRows = activeRevIds.length
    ? await withDbError(() =>
        db
          .select({ revisionId: organizerRevisionSkills.revisionId, label: skills.label })
          .from(organizerRevisionSkills)
          .innerJoin(skills, eq(skills.id, organizerRevisionSkills.skillId))
          .where(inArray(organizerRevisionSkills.revisionId, activeRevIds))
          .orderBy(asc(organizerRevisionSkills.ordinal)),
      )
    : [];
  const skillsByRev = new Map<number, string[]>();
  for (const row of skillRows) {
    const list = skillsByRev.get(row.revisionId) ?? [];
    list.push(row.label);
    skillsByRev.set(row.revisionId, list);
  }

  return {
    former: formerRows,
    active: activeRows.map(
      ({ revisionId, objectKey, legacyThumbnail, emoji, dndPosition, ...card }): OrganizerCard => ({
        ...card,
        dndPosition: dndPosition as OrganizerCard['dndPosition'],
        technicalStack: skillsByRev.get(revisionId) ?? [],
        thumbnail: objectKey ? publicMedia(objectKey) : (legacyThumbnail ?? undefined),
        emoji: emoji ?? undefined,
      }),
    ),
  };
}
