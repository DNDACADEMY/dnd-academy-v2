import 'server-only';
import { and, asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { ContentKind, ContentRecord, ContentSummary } from './content-contract';
import { cmsDb, type CmsExecutor, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import {
  cohorts,
  mediaAssetsTable,
  organizerRevisionDetails,
  organizerRevisionLinks,
  organizerRevisionSkills,
  organizerRevisions,
  organizers,
  projectRevisionImages,
  projectRevisionLinks,
  projectRevisionSkills,
  projectRevisionsFull,
  projects,
  reviewRevisionLinks,
  reviewRevisions,
  reviews,
  skills,
} from './schema';
import { DatabaseError } from './supabase';

type RevisionRowMeta = {
  id: number;
  editNumber: number;
  state: 'draft' | 'published' | 'archived';
};

async function loadLinks(
  executor: CmsExecutor,
  kind: ContentKind,
  revisionId: number,
): Promise<ContentRecord['links']> {
  const table =
    kind === 'project' ? projectRevisionLinks : kind === 'organizer' ? organizerRevisionLinks : reviewRevisionLinks;
  const rows = await executor
    .select({ kind: table.kind, url: table.url })
    .from(table)
    .where(eq(table.revisionId, revisionId))
    .orderBy(asc(table.ordinal));
  return rows as ContentRecord['links'];
}

export async function loadContentData(
  executor: CmsExecutor,
  kind: ContentKind,
  revisionId: number,
): Promise<ContentRecord> {
  if (kind === 'project') {
    const [baseRows, images, skillRows, links] = await Promise.all([
      executor
        .select({
          id: projectRevisionsFull.parentId,
          editNumber: projectRevisionsFull.editNumber,
          revisionId: projectRevisionsFull.id,
          name: projectRevisionsFull.name,
          title: projectRevisionsFull.title,
          description: projectRevisionsFull.description,
          cohort: cohorts.ordinal,
          thumbnailId: projectRevisionsFull.thumbnailId,
          pdfId: projectRevisionsFull.pdfId,
          legacyThumbnail: projectRevisionsFull.legacyThumbnail,
          legacyPdf: projectRevisionsFull.legacyPdf,
        })
        .from(projectRevisionsFull)
        .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
        .where(eq(projectRevisionsFull.id, revisionId))
        .limit(1),
      executor
        .select({
          mediaId: projectRevisionImages.mediaId,
          legacyUrl: projectRevisionImages.legacyUrl,
        })
        .from(projectRevisionImages)
        .where(eq(projectRevisionImages.revisionId, revisionId))
        .orderBy(asc(projectRevisionImages.ordinal)),
      executor
        .select({ label: skills.label })
        .from(projectRevisionSkills)
        .innerJoin(skills, eq(skills.id, projectRevisionSkills.skillId))
        .where(eq(projectRevisionSkills.revisionId, revisionId))
        .orderBy(asc(projectRevisionSkills.ordinal)),
      loadLinks(executor, kind, revisionId),
    ]);
    return {
      ...baseRows[0],
      images,
      skills: skillRows.map((row) => row.label),
      links,
    };
  }

  if (kind === 'organizer') {
    const [baseRows, detailRows, skillRows, links] = await Promise.all([
      executor
        .select({
          id: organizerRevisions.parentId,
          editNumber: organizerRevisions.editNumber,
          revisionId: organizerRevisions.id,
          name: organizerRevisions.name,
          author: organizerRevisions.author,
          position: organizerRevisions.position,
          description: organizerRevisions.introduction,
          mbti: organizerRevisions.mbti,
          emoji: organizerRevisions.emoji,
          isArchived: organizerRevisions.isArchived,
          thumbnailId: organizerRevisions.thumbnailId,
          legacyThumbnail: organizerRevisions.legacyThumbnail,
        })
        .from(organizerRevisions)
        .where(eq(organizerRevisions.id, revisionId))
        .limit(1),
      executor
        .select({
          kind: organizerRevisionDetails.kind,
          body: organizerRevisionDetails.body,
        })
        .from(organizerRevisionDetails)
        .where(eq(organizerRevisionDetails.revisionId, revisionId))
        .orderBy(asc(organizerRevisionDetails.kind), asc(organizerRevisionDetails.ordinal)),
      executor
        .select({ label: skills.label })
        .from(organizerRevisionSkills)
        .innerJoin(skills, eq(skills.id, organizerRevisionSkills.skillId))
        .where(eq(organizerRevisionSkills.revisionId, revisionId))
        .orderBy(asc(organizerRevisionSkills.ordinal)),
      loadLinks(executor, kind, revisionId),
    ]);
    const base = baseRows[0];
    return {
      ...base,
      mbti: base.mbti ?? undefined,
      details: detailRows as ContentRecord['details'],
      skills: skillRows.map((row) => row.label),
      links,
    };
  }

  const [baseRows, links] = await Promise.all([
    executor
      .select({
        id: reviewRevisions.parentId,
        editNumber: reviewRevisions.editNumber,
        revisionId: reviewRevisions.id,
        name: reviewRevisions.name,
        position: reviewRevisions.position,
        description: reviewRevisions.body,
        cohort: cohorts.ordinal,
        projectId: reviewRevisions.projectId,
        originalProjectName: reviewRevisions.originalProjectName,
      })
      .from(reviewRevisions)
      .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
      .where(eq(reviewRevisions.id, revisionId))
      .limit(1),
    loadLinks(executor, kind, revisionId),
  ]);
  return {
    ...baseRows[0],
    links,
  };
}

export async function readPublishedContentInTx(
  executor: CmsExecutor,
  kind: ContentKind,
  selectedId?: number,
): Promise<ContentRecord[]> {
  const table = kind === 'project' ? projectRevisionsFull : kind === 'organizer' ? organizerRevisions : reviewRevisions;
  const rows = await executor
    .select({ id: table.id })
    .from(table)
    .where(
      selectedId !== undefined
        ? and(eq(table.state, 'published'), eq(table.parentId, selectedId))
        : eq(table.state, 'published'),
    )
    .orderBy(asc(table.parentId));
  return Promise.all(rows.map(({ id }) => loadContentData(executor, kind, id)));
}

export async function readPublishedContentRows(kind: ContentKind, selectedId?: number): Promise<ContentRecord[]> {
  return withDbError(() => readPublishedContentInTx(cmsDb(), kind, selectedId));
}

export async function readPublishedProjectName(projectId: number): Promise<string | null> {
  const rows = await withDbError(() =>
    cmsDb()
      .select({ name: projectRevisionsFull.name })
      .from(projectRevisionsFull)
      .where(and(eq(projectRevisionsFull.state, 'published'), eq(projectRevisionsFull.parentId, projectId)))
      .limit(1),
  );
  return rows.at(0)?.name ?? null;
}

export async function readEditableContentInTx(
  executor: CmsExecutor,
  kind: ContentKind,
  selectedId?: number,
): Promise<ContentRecord[]> {
  type EditableMeta = {
    id: number;
    parentId: number;
    state: ContentRecord['state'];
    liveRevisionId: number | null;
    liveEditNumber: number | null;
  };

  let revisions: EditableMeta[];
  if (kind === 'project') {
    const pub = alias(projectRevisionsFull, 'pub');
    revisions = await executor
      .selectDistinctOn([projectRevisionsFull.parentId], {
        id: projectRevisionsFull.id,
        parentId: projectRevisionsFull.parentId,
        state: projectRevisionsFull.state,
        liveRevisionId: pub.id,
        liveEditNumber: pub.editNumber,
      })
      .from(projectRevisionsFull)
      .leftJoin(pub, and(eq(pub.parentId, projectRevisionsFull.parentId), eq(pub.state, 'published')))
      .where(selectedId !== undefined ? eq(projectRevisionsFull.parentId, selectedId) : undefined)
      .orderBy(asc(projectRevisionsFull.parentId), asc(projectRevisionsFull.state), desc(projectRevisionsFull.version));
  } else if (kind === 'organizer') {
    const pub = alias(organizerRevisions, 'pub');
    revisions = await executor
      .selectDistinctOn([organizerRevisions.parentId], {
        id: organizerRevisions.id,
        parentId: organizerRevisions.parentId,
        state: organizerRevisions.state,
        liveRevisionId: pub.id,
        liveEditNumber: pub.editNumber,
      })
      .from(organizerRevisions)
      .innerJoin(organizers, and(eq(organizers.id, organizerRevisions.parentId), isNull(organizers.deletedAt)))
      .leftJoin(pub, and(eq(pub.parentId, organizerRevisions.parentId), eq(pub.state, 'published')))
      .where(selectedId !== undefined ? eq(organizerRevisions.parentId, selectedId) : undefined)
      .orderBy(asc(organizerRevisions.parentId), asc(organizerRevisions.state), desc(organizerRevisions.version));
  } else {
    const pub = alias(reviewRevisions, 'pub');
    revisions = await executor
      .selectDistinctOn([reviewRevisions.parentId], {
        id: reviewRevisions.id,
        parentId: reviewRevisions.parentId,
        state: reviewRevisions.state,
        liveRevisionId: pub.id,
        liveEditNumber: pub.editNumber,
      })
      .from(reviewRevisions)
      .leftJoin(pub, and(eq(pub.parentId, reviewRevisions.parentId), eq(pub.state, 'published')))
      .where(selectedId !== undefined ? eq(reviewRevisions.parentId, selectedId) : undefined)
      .orderBy(asc(reviewRevisions.parentId), asc(reviewRevisions.state), desc(reviewRevisions.version));
  }

  return Promise.all(
    revisions.map(async (rev) => ({
      ...(await loadContentData(executor, kind, rev.id)),
      state: rev.state,
      liveRevisionId: rev.liveRevisionId,
      liveEditNumber: rev.liveEditNumber,
    })),
  );
}

export async function readEditableContent(actor: string, kind: ContentKind, id?: number): Promise<ContentRecord[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      return readEditableContentInTx(tx, kind, id);
    }),
  );
}

async function readWorkspaceSummaries(tx: CmsExecutor, kind: ContentKind): Promise<ContentSummary[]> {
  if (kind === 'project') {
    const pub = alias(projectRevisionsFull, 'pub');
    const rows = await tx
      .selectDistinctOn([projectRevisionsFull.parentId], {
        id: projectRevisionsFull.parentId,
        name: projectRevisionsFull.name,
        state: projectRevisionsFull.state,
        liveRevisionId: pub.id,
        cohort: cohorts.ordinal,
      })
      .from(projectRevisionsFull)
      .leftJoin(pub, and(eq(pub.parentId, projectRevisionsFull.parentId), eq(pub.state, 'published')))
      .leftJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
      .orderBy(asc(projectRevisionsFull.parentId), asc(projectRevisionsFull.state), desc(projectRevisionsFull.version));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      state: row.state,
      liveRevisionId: row.liveRevisionId,
      author: undefined,
      position: undefined,
      cohort: row.cohort,
      isArchived: null,
    }));
  }

  if (kind === 'organizer') {
    const pub = alias(organizerRevisions, 'pub');
    const rows = await tx
      .selectDistinctOn([organizerRevisions.parentId], {
        id: organizerRevisions.parentId,
        name: organizerRevisions.name,
        state: organizerRevisions.state,
        liveRevisionId: pub.id,
        author: organizerRevisions.author,
        position: organizerRevisions.position,
        pubIsArchived: pub.isArchived,
        isArchived: organizerRevisions.isArchived,
      })
      .from(organizerRevisions)
      .innerJoin(organizers, and(eq(organizers.id, organizerRevisions.parentId), isNull(organizers.deletedAt)))
      .leftJoin(pub, and(eq(pub.parentId, organizerRevisions.parentId), eq(pub.state, 'published')))
      .orderBy(asc(organizerRevisions.parentId), asc(organizerRevisions.state), desc(organizerRevisions.version));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      state: row.state,
      liveRevisionId: row.liveRevisionId,
      author: row.author,
      position: row.position,
      cohort: null,
      isArchived: row.pubIsArchived ?? row.isArchived,
    }));
  }

  const pub = alias(reviewRevisions, 'pub');
  const rows = await tx
    .selectDistinctOn([reviewRevisions.parentId], {
      id: reviewRevisions.parentId,
      name: reviewRevisions.name,
      state: reviewRevisions.state,
      liveRevisionId: pub.id,
      position: reviewRevisions.position,
      cohort: cohorts.ordinal,
    })
    .from(reviewRevisions)
    .leftJoin(pub, and(eq(pub.parentId, reviewRevisions.parentId), eq(pub.state, 'published')))
    .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
    .orderBy(asc(reviewRevisions.parentId), asc(reviewRevisions.state), desc(reviewRevisions.version));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    state: row.state,
    liveRevisionId: row.liveRevisionId,
    author: undefined,
    position: row.position,
    cohort: row.cohort,
    isArchived: null,
  }));
}

export async function readContentWorkspace(
  actor: string,
  kind: ContentKind,
  selectedId: number | null,
): Promise<{ rows: ContentSummary[]; initial: ContentRecord | null }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const [rows, initialRows] = await Promise.all([
        readWorkspaceSummaries(tx, kind),
        selectedId !== null ? readEditableContentInTx(tx, kind, selectedId) : Promise.resolve([]),
      ]);
      return {
        rows,
        initial: initialRows[0] ?? null,
      };
    }),
  );
}

async function createAndLockParent(tx: CmsExecutor, kind: ContentKind, selectedId: number | null): Promise<number> {
  const table = kind === 'project' ? projects : kind === 'organizer' ? organizers : reviews;
  let parent = selectedId;
  if (parent === null) {
    const [created] = await tx.insert(table).values({}).returning({ id: table.id });
    parent = created.id;
  }
  const locked = await tx.select({ id: table.id }).from(table).where(eq(table.id, parent)).for('update');
  if (!locked.length) throw new DatabaseError('P0002');
  return parent;
}

async function findCurrentRevision(
  tx: CmsExecutor,
  kind: ContentKind,
  parent: number,
  operation: 'save' | 'publish' | 'unpublish',
): Promise<RevisionRowMeta | undefined> {
  const table = kind === 'project' ? projectRevisionsFull : kind === 'organizer' ? organizerRevisions : reviewRevisions;
  if (operation === 'unpublish') {
    const [row] = await tx
      .select({ id: table.id, editNumber: table.editNumber, state: table.state })
      .from(table)
      .where(and(eq(table.parentId, parent), eq(table.state, 'published')));
    return row;
  }
  const [row] = await tx
    .select({ id: table.id, editNumber: table.editNumber, state: table.state })
    .from(table)
    .where(eq(table.parentId, parent))
    .orderBy(asc(table.state), desc(table.version))
    .limit(1);
  return row;
}

async function allocateVersionAndEdit(
  tx: CmsExecutor,
  kind: ContentKind,
  parent: number,
  state: RevisionRowMeta['state'] | null,
  revision: number | null,
): Promise<{ version: number; edit: number }> {
  const table = kind === 'project' ? projectRevisionsFull : kind === 'organizer' ? organizerRevisions : reviewRevisions;
  if (state !== 'draft') {
    const [row] = await tx
      .select({ maxVersion: max(table.version) })
      .from(table)
      .where(eq(table.parentId, parent));
    return { version: (row?.maxVersion ?? 0) + 1, edit: 1 };
  }
  const [deleted] = await tx
    .delete(table)
    .where(eq(table.id, revision!))
    .returning({ version: table.version, editNumber: table.editNumber });
  return { version: deleted.version, edit: deleted.editNumber + 1 };
}

async function insertRevisionLinks(
  tx: CmsExecutor,
  kind: ContentKind,
  revisionId: number,
  links: { kind: string; url: string }[],
) {
  if (!links.length) return;
  const table =
    kind === 'project' ? projectRevisionLinks : kind === 'organizer' ? organizerRevisionLinks : reviewRevisionLinks;
  await tx
    .insert(table)
    .values(links.map((link, ordinal) => ({ revisionId, ordinal, kind: link.kind, url: link.url })));
}

async function insertRevisionSkills(
  tx: CmsExecutor,
  kind: Exclude<ContentKind, 'review'>,
  revisionId: number,
  skillLabels: string[],
) {
  if (!skillLabels.length) return;
  const uniqueSkills = [...new Set(skillLabels)].sort();
  await tx
    .insert(skills)
    .values(uniqueSkills.map((label) => ({ label })))
    .onConflictDoNothing({ target: skills.label });
  const skillRows = await tx
    .select({ id: skills.id, label: skills.label })
    .from(skills)
    .where(inArray(skills.label, uniqueSkills));
  const idByLabel = new Map(skillRows.map((row) => [row.label, row.id]));

  const seenSkillIds = new Set<number>();
  const rowsToInsert: { revisionId: number; skillId: number; ordinal: number }[] = [];
  for (let ordinal = 0; ordinal < skillLabels.length; ordinal++) {
    const skillId = idByLabel.get(skillLabels[ordinal]);
    if (skillId === undefined || seenSkillIds.has(skillId)) continue;
    seenSkillIds.add(skillId);
    rowsToInsert.push({ revisionId, skillId, ordinal });
  }
  if (!rowsToInsert.length) return;
  const table = kind === 'project' ? projectRevisionSkills : organizerRevisionSkills;
  await tx.insert(table).values(rowsToInsert);
}

async function collectRevisionAssets(tx: CmsExecutor, kind: ContentKind, revisionId: number): Promise<string[]> {
  const assetSet = new Set<string>();
  if (kind === 'project') {
    const [revRows, imageRows] = await Promise.all([
      tx
        .select({
          thumbnailId: projectRevisionsFull.thumbnailId,
          pdfId: projectRevisionsFull.pdfId,
        })
        .from(projectRevisionsFull)
        .where(eq(projectRevisionsFull.id, revisionId))
        .limit(1),
      tx
        .select({ mediaId: projectRevisionImages.mediaId })
        .from(projectRevisionImages)
        .where(eq(projectRevisionImages.revisionId, revisionId)),
    ]);
    const rev = revRows.at(0);
    if (rev?.thumbnailId) assetSet.add(rev.thumbnailId);
    if (rev?.pdfId) assetSet.add(rev.pdfId);
    for (const image of imageRows) {
      if (image.mediaId) assetSet.add(image.mediaId);
    }
  } else if (kind === 'organizer') {
    const [rev] = await tx
      .select({ thumbnailId: organizerRevisions.thumbnailId })
      .from(organizerRevisions)
      .where(eq(organizerRevisions.id, revisionId))
      .limit(1);
    if (rev?.thumbnailId) assetSet.add(rev.thumbnailId);
  }
  return [...assetSet];
}

export async function writeContentRecordInTx(
  tx: CmsExecutor,
  input: {
    actor: string;
    kind: ContentKind;
    selectedId: number | null;
    expectedRevision: number | null;
    expectedEdit: number | null;
    operation: 'save' | 'publish' | 'unpublish';
    payload: unknown;
  },
): Promise<{ id: number; revisionId: number; editNumber: number }> {
  const { actor, kind, selectedId, expectedRevision, expectedEdit, operation, payload } = input;
  await requireAdmin(tx, actor, 'content');
  if (selectedId === null && operation !== 'save') throw new DatabaseError('22023');

  const parent = await createAndLockParent(tx, kind, selectedId);
  const current = await findCurrentRevision(tx, kind, parent, operation);
  let revision = current ? current.id : null;
  let edit = current ? current.editNumber : null;
  const state = current?.state ?? null;
  if (expectedRevision !== revision || expectedEdit !== edit) throw new DatabaseError('40001');

  const revTable =
    kind === 'project' ? projectRevisionsFull : kind === 'organizer' ? organizerRevisions : reviewRevisions;

  if (operation === 'save') {
    const data = payload as Record<string, unknown>;
    const thumbnail = (data.thumbnailId as string | null | undefined) ?? null;
    const pdf = (data.pdfId as string | null | undefined) ?? null;
    let cohortId: number | null = null;
    if (data.cohort != null) {
      const [cohortRow] = await tx
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(eq(cohorts.ordinal, Number(data.cohort)))
        .limit(1);
      if (!cohortRow) throw new DatabaseError('P0002');
      cohortId = cohortRow.id;
    }

    const allocated = await allocateVersionAndEdit(tx, kind, parent, state, revision);
    const versionNumber = allocated.version;
    edit = allocated.edit;

    if (kind === 'project') {
      const [inserted] = await tx
        .insert(projectRevisionsFull)
        .values({
          parentId: parent,
          version: versionNumber,
          editNumber: edit,
          editor: actor,
          state: 'draft',
          name: data.name as string,
          title: data.title as string,
          description: data.description as string,
          cohortId: cohortId!,
          thumbnailId: thumbnail,
          pdfId: pdf,
          legacyThumbnail: (data.legacyThumbnail as string | null) ?? null,
          legacyPdf: (data.legacyPdf as string | null) ?? null,
        })
        .returning({ id: projectRevisionsFull.id });
      revision = inserted.id;

      const images = (data.images as { mediaId: string | null; legacyUrl: string | null }[] | undefined) ?? [];
      if (images.length) {
        await tx.insert(projectRevisionImages).values(
          images.map((image, ordinal) => ({
            revisionId: revision!,
            ordinal,
            mediaId: image.mediaId,
            legacyUrl: image.legacyUrl,
          })),
        );
      }
    } else if (kind === 'organizer') {
      const [inserted] = await tx
        .insert(organizerRevisions)
        .values({
          parentId: parent,
          version: versionNumber,
          editNumber: edit,
          editor: actor,
          state: 'draft',
          name: data.name as string,
          author: data.author as string,
          position: data.position as string,
          introduction: data.description as string,
          mbti: (data.mbti as string | null) ?? null,
          emoji: (data.emoji as string | null) ?? null,
          isArchived: Boolean(data.isArchived),
          thumbnailId: thumbnail,
          legacyThumbnail: (data.legacyThumbnail as string | null) ?? null,
        })
        .returning({ id: organizerRevisions.id });
      revision = inserted.id;

      const details = (data.details as { kind: string; body: string }[] | undefined) ?? [];
      if (details.length) {
        await tx.insert(organizerRevisionDetails).values(
          details.map((detail, ordinal) => ({
            revisionId: revision!,
            kind: detail.kind,
            ordinal,
            body: detail.body,
          })),
        );
      }
    } else {
      const [inserted] = await tx
        .insert(reviewRevisions)
        .values({
          parentId: parent,
          version: versionNumber,
          editNumber: edit,
          editor: actor,
          state: 'draft',
          name: data.name as string,
          position: data.position as string,
          body: data.description as string,
          cohortId,
          projectId: (data.projectId as number | null) ?? null,
          originalProjectName: (data.originalProjectName as string | null) ?? '',
        })
        .returning({ id: reviewRevisions.id });
      revision = inserted.id;
    }

    const links = (data.links as { kind: string; url: string }[] | undefined) ?? [];
    await insertRevisionLinks(tx, kind, revision, links);

    if (kind !== 'review') {
      const skillLabels = (data.skills as string[] | undefined) ?? [];
      await insertRevisionSkills(tx, kind, revision, skillLabels);
    }
  } else if (operation === 'publish' && state === 'draft' && revision !== null) {
    const replacements = (payload as Record<string, string>) ?? {};
    const assets = await collectRevisionAssets(tx, kind, revision);
    const publicAsset = alias(mediaAssetsTable, 'public_asset');

    for (const asset of assets) {
      const targetId = replacements[asset] ?? asset;
      const matched = await tx
        .select({ id: publicAsset.id })
        .from(mediaAssetsTable)
        .innerJoin(
          publicAsset,
          and(
            eq(publicAsset.sha256, mediaAssetsTable.sha256),
            eq(publicAsset.mime, mediaAssetsTable.mime),
            eq(publicAsset.bytes, mediaAssetsTable.bytes),
          ),
        )
        .where(
          and(
            eq(mediaAssetsTable.id, asset),
            eq(mediaAssetsTable.ready, true),
            eq(publicAsset.ready, true),
            eq(publicAsset.bucket, 'cms-public'),
            eq(publicAsset.id, targetId),
          ),
        )
        .limit(1);
      if (!matched.length) throw new DatabaseError('P0002');
      const publicAssetId = matched[0].id;
      if (kind === 'project') {
        await tx
          .update(projectRevisionsFull)
          .set({
            thumbnailId: sql`case when ${projectRevisionsFull.thumbnailId} = ${asset}::uuid then ${publicAssetId}::uuid else ${projectRevisionsFull.thumbnailId} end`,
            pdfId: sql`case when ${projectRevisionsFull.pdfId} = ${asset}::uuid then ${publicAssetId}::uuid else ${projectRevisionsFull.pdfId} end`,
          })
          .where(eq(projectRevisionsFull.id, revision));
        await tx
          .update(projectRevisionImages)
          .set({ mediaId: publicAssetId })
          .where(and(eq(projectRevisionImages.revisionId, revision), eq(projectRevisionImages.mediaId, asset)));
      } else {
        await tx
          .update(organizerRevisions)
          .set({ thumbnailId: publicAssetId })
          .where(and(eq(organizerRevisions.id, revision), eq(organizerRevisions.thumbnailId, asset)));
      }
    }

    await tx
      .update(revTable)
      .set({ state: 'archived' })
      .where(and(eq(revTable.parentId, parent), eq(revTable.state, 'published')));
    await tx.update(revTable).set({ state: 'published' }).where(eq(revTable.id, revision));
  } else if (operation === 'unpublish' && revision !== null) {
    await tx.update(revTable).set({ state: 'archived' }).where(eq(revTable.id, revision));
  } else {
    throw new DatabaseError('22023');
  }

  await recordAudit(tx, actor, operation, `${kind}/${parent}`);
  return { id: parent, revisionId: revision!, editNumber: edit! };
}

export async function writeContentRecord(input: {
  actor: string;
  kind: ContentKind;
  selectedId: number | null;
  expectedRevision: number | null;
  expectedEdit: number | null;
  operation: 'save' | 'publish' | 'unpublish';
  payload: unknown;
}): Promise<{ id: number; revisionId: number; editNumber: number }> {
  return withDbError(() => cmsDb().transaction((tx) => writeContentRecordInTx(tx, input)));
}

export async function softDeleteOrganizer(input: {
  actor: string;
  selectedId: number;
  expectedRevision: number | null;
  expectedEdit: number | null;
}): Promise<{ id: number }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, input.actor, 'content');
      const locked = await tx
        .select({ id: organizers.id })
        .from(organizers)
        .where(and(eq(organizers.id, input.selectedId), isNull(organizers.deletedAt)))
        .for('update');
      if (!locked.length) throw new DatabaseError('40001');

      const [latest] = await tx
        .select({ id: organizerRevisions.id, editNumber: organizerRevisions.editNumber })
        .from(organizerRevisions)
        .where(eq(organizerRevisions.parentId, input.selectedId))
        .orderBy(asc(organizerRevisions.state), desc(organizerRevisions.version))
        .limit(1);
      if (!latest || latest.id !== input.expectedRevision || latest.editNumber !== input.expectedEdit) {
        throw new DatabaseError('40001');
      }

      await tx
        .update(organizerRevisions)
        .set({ state: 'archived' })
        .where(and(eq(organizerRevisions.parentId, input.selectedId), eq(organizerRevisions.state, 'published')));
      await tx
        .update(organizers)
        .set({ deletedAt: sql`clock_timestamp()` })
        .where(eq(organizers.id, input.selectedId));
      await recordAudit(tx, input.actor, 'organizer.delete', `organizer/${input.selectedId}`);
      return { id: input.selectedId };
    }),
  );
}
