import 'server-only';
import type { ProjectListCard, ReviewListCard } from '@dnd-academy/core';
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';

import { cmsDb, withDbError } from './db';
import { publicBucket, publicMedia } from './media-assets';
import {
  adminAudit,
  cohorts,
  homeState,
  mediaAssetsTable,
  organizerRevisions,
  projectRevisionsFull,
  projectRevisionSkills,
  reviewRevisionLinks,
  reviewRevisions,
  skills,
} from './schema';

export async function listPublishedProjects(flag: string | null) {
  const db = cmsDb();
  const flagOrdinal = flag && /^\d+기$/.test(flag) ? Number(flag.slice(0, -1)) : flag ? -1 : null;

  const [countRows, cardRows] = await withDbError(() =>
    Promise.all([
      db
        .select({ ordinal: cohorts.ordinal, total: count() })
        .from(projectRevisionsFull)
        .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
        .where(eq(projectRevisionsFull.state, 'published'))
        .groupBy(cohorts.ordinal),
      db
        .select({
          revisionId: projectRevisionsFull.id,
          id: projectRevisionsFull.parentId,
          ordinal: cohorts.ordinal,
          name: projectRevisionsFull.name,
          title: projectRevisionsFull.title,
          legacyThumbnail: projectRevisionsFull.legacyThumbnail,
          objectKey: mediaAssetsTable.objectKey,
        })
        .from(projectRevisionsFull)
        .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
        .leftJoin(
          mediaAssetsTable,
          and(
            eq(mediaAssetsTable.id, projectRevisionsFull.thumbnailId),
            eq(mediaAssetsTable.bucket, publicBucket),
            eq(mediaAssetsTable.ready, true),
          ),
        )
        .where(
          flagOrdinal !== null
            ? and(eq(projectRevisionsFull.state, 'published'), eq(cohorts.ordinal, flagOrdinal))
            : eq(projectRevisionsFull.state, 'published'),
        )
        .orderBy(desc(cohorts.ordinal), asc(projectRevisionsFull.parentId)),
    ]),
  );

  const revIds = cardRows.map((r) => r.revisionId);
  const skillRows = revIds.length
    ? await withDbError(() =>
        db
          .select({ revisionId: projectRevisionSkills.revisionId, label: skills.label })
          .from(projectRevisionSkills)
          .innerJoin(skills, eq(skills.id, projectRevisionSkills.skillId))
          .where(inArray(projectRevisionSkills.revisionId, revIds))
          .orderBy(asc(projectRevisionSkills.ordinal)),
      )
    : [];
  const skillsByRev = new Map<number, string[]>();
  for (const row of skillRows) {
    const list = skillsByRev.get(row.revisionId) ?? [];
    list.push(row.label);
    skillsByRev.set(row.revisionId, list);
  }

  return {
    projects: cardRows.map(({ revisionId, ordinal, legacyThumbnail, objectKey, ...card }): ProjectListCard => ({
      ...card,
      flag: `${ordinal}기`,
      thumbnail: (objectKey && publicMedia(objectKey)) || legacyThumbnail || '',
      skill: skillsByRev.get(revisionId) ?? [],
    })),
    counts: Object.fromEntries(countRows.map(({ ordinal, total }) => [`${ordinal}기`, Number(total)])),
  };
}

export async function listPublishedReviews(position: string | null) {
  const db = cmsDb();
  const [countRows, cardRows] = await withDbError(() =>
    Promise.all([
      db
        .select({ position: reviewRevisions.position, total: count() })
        .from(reviewRevisions)
        .where(eq(reviewRevisions.state, 'published'))
        .groupBy(reviewRevisions.position),
      db
        .select({
          revisionId: reviewRevisions.id,
          id: reviewRevisions.parentId,
          name: reviewRevisions.name,
          position: reviewRevisions.position,
          review: reviewRevisions.body,
          projectId: projectRevisionsFull.parentId,
          ordinal: cohorts.ordinal,
        })
        .from(reviewRevisions)
        .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
        .leftJoin(
          projectRevisionsFull,
          and(
            eq(projectRevisionsFull.parentId, reviewRevisions.projectId),
            eq(projectRevisionsFull.state, 'published'),
          ),
        )
        .where(
          position !== null
            ? and(eq(reviewRevisions.state, 'published'), eq(reviewRevisions.position, position))
            : eq(reviewRevisions.state, 'published'),
        )
        .orderBy(sql`${cohorts.ordinal} desc nulls last`, asc(reviewRevisions.parentId)),
    ]),
  );

  const revIds = cardRows.map((r) => r.revisionId);
  const linkRows = revIds.length
    ? await withDbError(() =>
        db
          .select({
            revisionId: reviewRevisionLinks.revisionId,
            kind: reviewRevisionLinks.kind,
            url: reviewRevisionLinks.url,
          })
          .from(reviewRevisionLinks)
          .where(
            and(inArray(reviewRevisionLinks.revisionId, revIds), ne(sql`lower(${reviewRevisionLinks.kind})`, 'email')),
          )
          .orderBy(asc(reviewRevisionLinks.ordinal)),
      )
    : [];
  const linksByRev = new Map<number, Record<string, string>>();
  for (const row of linkRows) {
    const map = linksByRev.get(row.revisionId) ?? {};
    map[row.kind] = row.url;
    linksByRev.set(row.revisionId, map);
  }

  return {
    reviews: cardRows.map(({ revisionId, ordinal: _ordinal, position: cardPosition, ...card }): ReviewListCard => ({
      ...card,
      position: cardPosition as ReviewListCard['position'],
      links: linksByRev.get(revisionId) ?? {},
    })),
    counts: Object.fromEntries(countRows.map(({ position: pos, total }) => [pos, Number(total)])),
  };
}

export async function listPublishedProjectIds(): Promise<number[]> {
  const rows = await withDbError(() =>
    cmsDb()
      .select({ id: projectRevisionsFull.parentId })
      .from(projectRevisionsFull)
      .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
      .where(eq(projectRevisionsFull.state, 'published'))
      .orderBy(desc(cohorts.ordinal), asc(projectRevisionsFull.parentId)),
  );
  return rows.map(({ id }) => id);
}

type SitemapItem = { id: number; lastModified: string | null };

export async function readPublishedSitemapEntries() {
  const db = cmsDb();
  const [auditRows, homeStateRows, projectRows, organizerRows] = await withDbError(() =>
    Promise.all([
      db
        .select({
          operation: adminAudit.operation,
          target: adminAudit.target,
          occurredAt: adminAudit.occurredAt,
        })
        .from(adminAudit)
        .where(inArray(adminAudit.operation, ['publish', 'unpublish', 'organizer.delete', 'home.publish'])),
      db.select({ publishedId: homeState.publishedId }).from(homeState).where(eq(homeState.singleton, true)).limit(1),
      db
        .select({ id: projectRevisionsFull.parentId })
        .from(projectRevisionsFull)
        .where(eq(projectRevisionsFull.state, 'published'))
        .orderBy(asc(projectRevisionsFull.parentId)),
      db
        .select({ id: organizerRevisions.parentId })
        .from(organizerRevisions)
        .where(eq(organizerRevisions.state, 'published'))
        .orderBy(asc(organizerRevisions.parentId)),
    ]),
  );

  const publishedHomeSuffix = homeStateRows.at(0) ? `->${homeStateRows[0].publishedId}` : null;
  let home: string | null = null;
  let projectList: string | null = null;
  let organizerList: string | null = null;
  let reviewList: string | null = null;
  const publishedAtByTarget = new Map<string, string>();

  const maxIso = (current: string | null, candidate: string) =>
    current === null || candidate > current ? candidate : current;

  for (const row of auditRows) {
    if (row.operation === 'home.publish') {
      if (publishedHomeSuffix && row.target.startsWith('home/') && row.target.endsWith(publishedHomeSuffix)) {
        home = maxIso(home, row.occurredAt);
      }
      continue;
    }
    if (!/^(project|organizer|review)\/[0-9]+$/.test(row.target)) continue;
    if (row.target.startsWith('project/')) projectList = maxIso(projectList, row.occurredAt);
    if (row.target.startsWith('organizer/')) organizerList = maxIso(organizerList, row.occurredAt);
    if (row.target.startsWith('review/')) reviewList = maxIso(reviewList, row.occurredAt);
    if (row.operation === 'publish') {
      publishedAtByTarget.set(row.target, maxIso(publishedAtByTarget.get(row.target) ?? null, row.occurredAt)!);
    }
  }

  return {
    home,
    projectList,
    organizerList,
    reviewList,
    projects: projectRows.map(({ id }): SitemapItem => ({
      id,
      lastModified: publishedAtByTarget.get(`project/${id}`) ?? null,
    })),
    organizers: organizerRows.map(({ id }): SitemapItem => ({
      id,
      lastModified: publishedAtByTarget.get(`organizer/${id}`) ?? null,
    })),
  };
}
