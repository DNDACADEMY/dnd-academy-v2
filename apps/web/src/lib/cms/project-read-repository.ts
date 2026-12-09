import 'server-only';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';

import type { ContentRecord } from './content-contract';
import { cmsDb, withDbError } from './db';
import { publicBucket, publicMedia } from './media-assets';
import type { ProjectReadRepository } from './project-reader';
import { publishedContent } from './published-content-repository';
import {
  cohorts,
  mediaAssetsTable,
  projectRevisionsFull,
  projectRevisionSkills,
  reviewRevisionLinks,
  reviewRevisions,
  skills,
} from './schema';

export const projectReadRepository = {
  async findPublishedProject(id) {
    const {
      rows: [record],
      media,
    } = await publishedContent('project', id);
    return record ? { record, media } : undefined;
  },
  async findRelatedContent(id) {
    const db = cmsDb();
    const selectedRows = await withDbError(() =>
      db
        .select({
          parentId: projectRevisionsFull.parentId,
          cohortId: projectRevisionsFull.cohortId,
          ordinal: cohorts.ordinal,
        })
        .from(projectRevisionsFull)
        .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
        .where(and(eq(projectRevisionsFull.parentId, id), eq(projectRevisionsFull.state, 'published')))
        .limit(1),
    );
    const selected = selectedRows.at(0);
    if (!selected) return null;

    const [projectRows, reviewRows] = await withDbError(() =>
      Promise.all([
        db
          .select({
            revisionId: projectRevisionsFull.id,
            id: projectRevisionsFull.parentId,
            name: projectRevisionsFull.name,
            title: projectRevisionsFull.title,
            legacyThumbnail: projectRevisionsFull.legacyThumbnail,
            objectKey: mediaAssetsTable.objectKey,
          })
          .from(projectRevisionsFull)
          .leftJoin(
            mediaAssetsTable,
            and(
              eq(mediaAssetsTable.id, projectRevisionsFull.thumbnailId),
              eq(mediaAssetsTable.bucket, publicBucket),
              eq(mediaAssetsTable.ready, true),
            ),
          )
          .where(
            and(
              eq(projectRevisionsFull.cohortId, selected.cohortId),
              eq(projectRevisionsFull.state, 'published'),
              ne(projectRevisionsFull.parentId, selected.parentId),
            ),
          )
          .orderBy(asc(projectRevisionsFull.parentId)),
        db
          .select({
            revisionId: reviewRevisions.id,
            id: reviewRevisions.parentId,
            editNumber: reviewRevisions.editNumber,
            name: reviewRevisions.name,
            position: reviewRevisions.position,
            description: reviewRevisions.body,
            cohort: cohorts.ordinal,
            projectId: reviewRevisions.projectId,
            originalProjectName: reviewRevisions.originalProjectName,
          })
          .from(reviewRevisions)
          .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
          .where(and(eq(reviewRevisions.projectId, selected.parentId), eq(reviewRevisions.state, 'published')))
          .orderBy(sql`${cohorts.ordinal} desc nulls last`, asc(reviewRevisions.parentId)),
      ]),
    );

    const projectRevIds = projectRows.map((p) => p.revisionId);
    const reviewRevIds = reviewRows.map((r) => r.revisionId);
    const [skillRows, linkRows] = await withDbError(() =>
      Promise.all([
        projectRevIds.length
          ? db
              .select({ revisionId: projectRevisionSkills.revisionId, label: skills.label })
              .from(projectRevisionSkills)
              .innerJoin(skills, eq(skills.id, projectRevisionSkills.skillId))
              .where(inArray(projectRevisionSkills.revisionId, projectRevIds))
              .orderBy(asc(projectRevisionSkills.ordinal))
          : Promise.resolve([]),
        reviewRevIds.length
          ? db
              .select({
                revisionId: reviewRevisionLinks.revisionId,
                kind: reviewRevisionLinks.kind,
                url: reviewRevisionLinks.url,
              })
              .from(reviewRevisionLinks)
              .where(inArray(reviewRevisionLinks.revisionId, reviewRevIds))
              .orderBy(asc(reviewRevisionLinks.ordinal))
          : Promise.resolve([]),
      ]),
    );

    const skillsByRev = new Map<number, string[]>();
    for (const row of skillRows) {
      const list = skillsByRev.get(row.revisionId) ?? [];
      list.push(row.label);
      skillsByRev.set(row.revisionId, list);
    }
    const linksByRev = new Map<number, ContentRecord['links']>();
    for (const row of linkRows) {
      const list = linksByRev.get(row.revisionId) ?? [];
      list.push({ kind: row.kind as ContentRecord['links'][number]['kind'], url: row.url });
      linksByRev.set(row.revisionId, list);
    }

    return {
      projects: projectRows.map(({ revisionId, legacyThumbnail, objectKey, ...card }) => ({
        ...card,
        cohort: selected.ordinal,
        thumbnail: (objectKey && publicMedia(objectKey)) || legacyThumbnail || '',
        skill: skillsByRev.get(revisionId) ?? [],
      })),
      reviews: reviewRows.map((review): ContentRecord => ({
        ...review,
        links: linksByRev.get(review.revisionId) ?? [],
      })),
    };
  },
} satisfies ProjectReadRepository;
