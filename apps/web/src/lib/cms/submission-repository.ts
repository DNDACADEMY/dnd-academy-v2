import 'server-only';
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import type { ContentKind, ContentRecord } from './content-contract';
import { loadContentData, readPublishedContentInTx } from './content-repository';
import { cmsDb, type CmsExecutor, DatabaseError, withDbError } from './db';
import { requireAdmin } from './db-helpers';
import {
  cmsUploads,
  cohorts,
  contentSubmissionDecisions,
  contentSubmissionDrafts,
  contentSubmissionImages,
  contentSubmissionLinks,
  contentSubmissionOrganizerDetails,
  contentSubmissionOrganizerProfiles,
  contentSubmissionReferences,
  contentSubmissionSessions,
  contentSubmissionSkills,
  mediaAssetsTable,
  organizers,
  projectRevisionsFull,
  projects,
  reviews,
  submissionTeamMembers,
  submissionTeams,
} from './schema';
import type { Submission, SubmissionLink } from './submission-contract';
import { loadSubmissionLinksByIds } from './submission-read-queries';

export {
  loadSubmissionLinksByIds,
  readOrganizerSubmissionHistory,
  readPendingSubmissionCount,
  readSubmissionSessionCredential,
  readSubmissionWorkspace,
  searchSubmissionContent,
  type SubmissionWaitingSummary,
} from './submission-read-queries';

export async function loadSubmissionSnapshot(executor: CmsExecutor, linkId: string): Promise<Submission> {
  const linkRows = await executor
    .select({
      id: contentSubmissionLinks.id,
      kind: contentSubmissionLinks.kind,
      baseRevisionId: contentSubmissionLinks.baseRevisionId,
      organizerPosition: contentSubmissionLinks.organizerPosition,
      cohort: cohorts.ordinal,
      projectId: submissionTeams.projectId,
      memberPosition: submissionTeamMembers.position,
    })
    .from(contentSubmissionLinks)
    .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
    .leftJoin(cohorts, eq(cohorts.id, submissionTeams.cohortId))
    .leftJoin(submissionTeamMembers, eq(submissionTeamMembers.id, contentSubmissionLinks.memberId))
    .where(eq(contentSubmissionLinks.id, linkId))
    .limit(1);
  const link = linkRows.at(0);
  if (!link) throw new DatabaseError('P0002');

  const [linkMap, draftRows, refs, skillRows, imageRows, profileRows, detailRows, projectNameRows] = await Promise.all([
    loadSubmissionLinksByIds(executor, [linkId]),
    executor.select().from(contentSubmissionDrafts).where(eq(contentSubmissionDrafts.linkId, linkId)).limit(1),
    executor
      .select({ kind: contentSubmissionReferences.kind, url: contentSubmissionReferences.url })
      .from(contentSubmissionReferences)
      .where(eq(contentSubmissionReferences.linkId, linkId))
      .orderBy(asc(contentSubmissionReferences.ordinal)),
    executor
      .select({ label: contentSubmissionSkills.label })
      .from(contentSubmissionSkills)
      .where(eq(contentSubmissionSkills.linkId, linkId))
      .orderBy(asc(contentSubmissionSkills.ordinal)),
    executor
      .select({ mediaId: contentSubmissionImages.mediaId, legacyUrl: contentSubmissionImages.legacyUrl })
      .from(contentSubmissionImages)
      .where(eq(contentSubmissionImages.linkId, linkId))
      .orderBy(asc(contentSubmissionImages.ordinal)),
    executor
      .select({ mbti: contentSubmissionOrganizerProfiles.mbti })
      .from(contentSubmissionOrganizerProfiles)
      .where(eq(contentSubmissionOrganizerProfiles.linkId, linkId))
      .limit(1),
    executor
      .select({
        kind: contentSubmissionOrganizerDetails.kind,
        body: contentSubmissionOrganizerDetails.body,
      })
      .from(contentSubmissionOrganizerDetails)
      .where(eq(contentSubmissionOrganizerDetails.linkId, linkId))
      .orderBy(asc(contentSubmissionOrganizerDetails.kind), asc(contentSubmissionOrganizerDetails.ordinal)),
    link.projectId !== null
      ? executor
          .select({ name: projectRevisionsFull.name })
          .from(projectRevisionsFull)
          .where(and(eq(projectRevisionsFull.parentId, link.projectId), eq(projectRevisionsFull.state, 'published')))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const linkData = linkMap.get(linkId);
  const draft = draftRows.at(0);
  if (!linkData || !draft) throw new DatabaseError('P0002');

  let organizerProfile: { mbti?: string; details?: { kind: string; body: string }[] } = {};
  if (link.kind === 'organizer') {
    const profile = profileRows.at(0);
    if (profile) {
      organizerProfile = { mbti: profile.mbti, details: detailRows };
    } else if (link.baseRevisionId !== null) {
      const original = await loadContentData(executor, 'organizer', link.baseRevisionId);
      const editableKinds = new Set(['now', 'previous', 'role', 'recommendation', 'interests']);
      organizerProfile = {
        mbti: original.mbti ?? '',
        details: (original.details ?? []).filter((d) => editableKinds.has(d.kind)),
      };
    } else {
      organizerProfile = { mbti: '', details: [] };
    }
  }

  return {
    ...linkData,
    projectName: projectNameRows.at(0)?.name ?? null,
    input: {
      name: draft.name,
      title: draft.title,
      description: draft.description,
      thumbnailId: draft.thumbnailId,
      pdfId: draft.pdfId,
      links: refs as Submission['input']['links'],
      skills: skillRows.map(({ label }) => label),
      images: imageRows,
      cohort: link.cohort,
      position: link.organizerPosition ?? link.memberPosition ?? null,
      projectId: link.projectId,
      ...(link.kind === 'organizer' ? organizerProfile : {}),
    } as Submission['input'],
  };
}

export async function requireSubmissionLink(executor: CmsExecutor, linkId: string, credential: string) {
  const rows = await executor
    .select()
    .from(contentSubmissionLinks)
    .where(and(eq(contentSubmissionLinks.id, linkId), eq(contentSubmissionLinks.tokenHash, credential)))
    .for('share')
    .limit(1);
  const link = rows.at(0);
  if (!link) throw new DatabaseError('P0002');
  if (link.revokedAt !== null || link.submittedAt !== null || Date.parse(link.expiresAt) <= Date.now()) {
    throw new DatabaseError('42501');
  }
  if (link.organizerId !== null) {
    const org = await executor
      .select({ id: organizers.id })
      .from(organizers)
      .where(and(eq(organizers.id, link.organizerId), isNull(organizers.deletedAt)))
      .for('share')
      .limit(1);
    if (!org.length) throw new DatabaseError('42501');
  }
  return link;
}

async function replaceSubmissionDraft(
  executor: CmsExecutor,
  linkId: string,
  kind: ContentKind,
  input: Record<string, unknown>,
) {
  await executor
    .update(contentSubmissionDrafts)
    .set({
      name: typeof input.name === 'string' ? input.name : '',
      title: typeof input.title === 'string' ? input.title : '',
      description: typeof input.description === 'string' ? input.description : '',
      thumbnailId: (input.thumbnailId as string | null | undefined) ?? null,
      pdfId: (input.pdfId as string | null | undefined) ?? null,
    })
    .where(eq(contentSubmissionDrafts.linkId, linkId));

  await Promise.all([
    executor.delete(contentSubmissionReferences).where(eq(contentSubmissionReferences.linkId, linkId)),
    executor.delete(contentSubmissionSkills).where(eq(contentSubmissionSkills.linkId, linkId)),
    executor.delete(contentSubmissionImages).where(eq(contentSubmissionImages.linkId, linkId)),
  ]);

  const rawLinks = (input.links as { kind: string; url: string }[] | undefined) ?? [];
  const validLinks = rawLinks.filter((v) => v.kind !== 'email' && /^https?:\/\//i.test(v.url));
  if (validLinks.length) {
    await executor
      .insert(contentSubmissionReferences)
      .values(validLinks.map((v, ordinal) => ({ linkId, ordinal, kind: v.kind, url: v.url })));
  }

  const rawSkills = (input.skills as string[] | undefined) ?? [];
  const validSkills = rawSkills.filter((label) => label.trim().length > 0);
  if (validSkills.length) {
    await executor
      .insert(contentSubmissionSkills)
      .values(validSkills.map((label, ordinal) => ({ linkId, ordinal, label })));
  }

  const rawImages = (input.images as { mediaId: string | null; legacyUrl: string | null }[] | undefined) ?? [];
  const validImages = rawImages.filter((img) => img.mediaId !== null || img.legacyUrl !== null);
  if (validImages.length) {
    await executor.insert(contentSubmissionImages).values(
      validImages.map((img, ordinal) => ({
        linkId,
        ordinal,
        mediaId: img.mediaId ?? null,
        legacyUrl: img.legacyUrl ?? null,
      })),
    );
  }

  if (kind === 'organizer' && ('mbti' in input || 'details' in input)) {
    const mbti = typeof input.mbti === 'string' ? input.mbti : '';
    await executor
      .insert(contentSubmissionOrganizerProfiles)
      .values({ linkId, mbti })
      .onConflictDoUpdate({ target: contentSubmissionOrganizerProfiles.linkId, set: { mbti } });
    await executor
      .delete(contentSubmissionOrganizerDetails)
      .where(eq(contentSubmissionOrganizerDetails.linkId, linkId));
    const editableKinds = new Set(['now', 'previous', 'role', 'recommendation', 'interests']);
    const details = ((input.details as { kind: string; body: string }[] | undefined) ?? []).filter((d) =>
      editableKinds.has(d.kind),
    );
    const counters = new Map<string, number>();
    const detailValues = details.map((d) => {
      const next = (counters.get(d.kind) ?? 0) + 1;
      counters.set(d.kind, next);
      return { linkId, kind: d.kind, ordinal: next, body: d.body };
    });
    if (detailValues.length) {
      await executor.insert(contentSubmissionOrganizerDetails).values(detailValues);
    }
  }
}

export async function openSubmissionSession(
  linkId: string,
  credential: string,
  sessionDigest: string,
): Promise<Submission> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireSubmissionLink(tx, linkId, credential);
      await tx
        .delete(contentSubmissionSessions)
        .where(lt(contentSubmissionSessions.expiresAt, new Date().toISOString()));
      await tx.insert(contentSubmissionSessions).values({
        sessionHash: sessionDigest,
        linkId,
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      return loadSubmissionSnapshot(tx, linkId);
    }),
  );
}

export async function readSubmissionRecord(linkId: string, credential: string): Promise<Submission> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireSubmissionLink(tx, linkId, credential);
      return loadSubmissionSnapshot(tx, linkId);
    }),
  );
}

export async function requireSubmissionLinkForMedia(linkId: string, credential: string) {
  return withDbError(() => cmsDb().transaction((tx) => requireSubmissionLink(tx, linkId, credential)));
}

export async function assertSubmissionMediaAccess(linkId: string, credential: string, assetId: string) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const link = await requireSubmissionLink(tx, linkId, credential);
      if (link.kind === 'review') throw new DatabaseError('42501');
      const inherited = link.baseRevisionId !== null ? await loadContentData(tx, link.kind, link.baseRevisionId) : null;
      const inheritedIds = new Set(
        [inherited?.thumbnailId, inherited?.pdfId, ...(inherited?.images ?? []).map((img) => img.mediaId)].filter(
          (id): id is string => Boolean(id),
        ),
      );
      const [assetRows, uploadRows] = await Promise.all([
        tx
          .select({ id: mediaAssetsTable.id })
          .from(mediaAssetsTable)
          .where(
            and(
              eq(mediaAssetsTable.id, assetId),
              eq(mediaAssetsTable.ready, true),
              eq(mediaAssetsTable.publicationPending, false),
            ),
          )
          .limit(1),
        tx
          .select({ id: cmsUploads.objectKey })
          .from(cmsUploads)
          .where(and(eq(cmsUploads.submissionLinkId, linkId), eq(cmsUploads.verifiedAssetId, assetId)))
          .limit(1),
      ]);
      if (!assetRows.length || (!uploadRows.length && !inheritedIds.has(assetId))) {
        throw new DatabaseError('42501');
      }
    }),
  );
}

export async function saveSubmissionRecord(input: {
  linkId: string;
  credential: string;
  expectedVersion: number;
  data: Record<string, unknown>;
  submit: boolean;
}): Promise<Submission> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await tx
        .select({ id: contentSubmissionLinks.id })
        .from(contentSubmissionLinks)
        .where(and(eq(contentSubmissionLinks.id, input.linkId), eq(contentSubmissionLinks.tokenHash, input.credential)))
        .for('update')
        .limit(1);
      const link = await requireSubmissionLink(tx, input.linkId, input.credential);
      const draftRows = await tx
        .select({ version: contentSubmissionDrafts.version })
        .from(contentSubmissionDrafts)
        .where(eq(contentSubmissionDrafts.linkId, input.linkId))
        .limit(1);
      const draft = draftRows.at(0);
      if (!draft) throw new DatabaseError('P0002');
      if (draft.version !== input.expectedVersion) throw new DatabaseError('40001');

      const name = typeof input.data.name === 'string' ? input.data.name.trim() : '';
      const title = typeof input.data.title === 'string' ? input.data.title.trim() : '';
      const description = typeof input.data.description === 'string' ? input.data.description.trim() : '';
      if (input.submit && (!name || (link.kind === 'project' && !title) || (link.kind === 'review' && !description))) {
        throw new DatabaseError('22023');
      }
      if (
        (link.kind === 'review' &&
          ['thumbnailId', 'pdfId', 'images', 'skills', 'title'].some((key) => key in input.data)) ||
        (link.kind === 'organizer' && ['pdfId', 'images', 'title'].some((key) => key in input.data))
      ) {
        throw new DatabaseError('22023');
      }

      const inherited = link.baseRevisionId !== null ? await loadContentData(tx, link.kind, link.baseRevisionId) : null;
      const inheritedLegacyUrls = new Set(
        (inherited?.images ?? []).map((img) => img.legacyUrl).filter((url): url is string => Boolean(url)),
      );
      const inheritedMediaIds = new Set(
        [inherited?.thumbnailId, inherited?.pdfId, ...(inherited?.images ?? []).map((img) => img.mediaId)].filter(
          (id): id is string => Boolean(id),
        ),
      );

      const mediaChecks: { mediaId: string | null; legacyUrl?: string | null; mime: string }[] = [
        { mediaId: (input.data.thumbnailId as string | null | undefined) ?? null, mime: 'image/webp' },
        { mediaId: (input.data.pdfId as string | null | undefined) ?? null, mime: 'application/pdf' },
        ...((input.data.images as { mediaId: string | null; legacyUrl: string | null }[] | undefined) ?? []).map(
          (img) => ({ mediaId: img.mediaId ?? null, legacyUrl: img.legacyUrl ?? null, mime: 'image/webp' }),
        ),
      ];

      for (const item of mediaChecks) {
        if (!item.mediaId) {
          if (item.legacyUrl && !inheritedLegacyUrls.has(item.legacyUrl)) throw new DatabaseError('22023');
          continue;
        }
        const [assetRows, uploadRows] = await Promise.all([
          tx
            .select({ id: mediaAssetsTable.id })
            .from(mediaAssetsTable)
            .where(
              and(
                eq(mediaAssetsTable.id, item.mediaId),
                eq(mediaAssetsTable.ready, true),
                eq(mediaAssetsTable.publicationPending, false),
                eq(mediaAssetsTable.mime, item.mime),
              ),
            )
            .limit(1),
          tx
            .select({ id: cmsUploads.objectKey })
            .from(cmsUploads)
            .where(and(eq(cmsUploads.submissionLinkId, input.linkId), eq(cmsUploads.verifiedAssetId, item.mediaId)))
            .limit(1),
        ]);
        if (!assetRows.length || (!uploadRows.length && !inheritedMediaIds.has(item.mediaId))) {
          throw new DatabaseError('22023');
        }
      }

      await replaceSubmissionDraft(tx, input.linkId, link.kind, input.data);
      const nowIso = new Date().toISOString();
      await tx
        .update(contentSubmissionDrafts)
        .set({ version: sql`${contentSubmissionDrafts.version} + 1`, savedAt: nowIso })
        .where(eq(contentSubmissionDrafts.linkId, input.linkId));
      if (input.submit) {
        await tx
          .update(contentSubmissionLinks)
          .set({ submittedAt: nowIso })
          .where(eq(contentSubmissionLinks.id, input.linkId));
      }
      return loadSubmissionSnapshot(tx, input.linkId);
    }),
  );
}

export async function runAdminSubmissionAction(
  actor: string,
  operation: 'teams' | 'member' | 'issue' | 'extend' | 'revoke',
  input: Record<string, unknown>,
): Promise<SubmissionLink | { changed: number }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');

      if (operation === 'teams') {
        const cohortId = Number(input.cohortId);
        const total = Number(input.count);
        const rows = Array.from({ length: total }, (_, index) => ({ cohortId, number: index + 1 }));
        const inserted = rows.length
          ? await tx.insert(submissionTeams).values(rows).onConflictDoNothing().returning({ id: submissionTeams.id })
          : [];
        return { changed: inserted.length };
      }

      if (operation === 'member') {
        await tx.insert(submissionTeamMembers).values({
          teamId: input.teamId as string,
          name: input.name as string,
          position: input.position as string,
        });
        return { changed: 1 };
      }

      if (operation === 'revoke') {
        const updated = await tx
          .update(contentSubmissionLinks)
          .set({ revokedAt: new Date().toISOString() })
          .where(
            and(
              eq(contentSubmissionLinks.id, input.linkId as string),
              isNull(contentSubmissionLinks.revokedAt),
              isNull(contentSubmissionLinks.submittedAt),
            ),
          )
          .returning({ id: contentSubmissionLinks.id });
        return { changed: updated.length };
      }

      if (operation === 'extend') {
        const newDeadline = input.expiresAt as string;
        if (Date.parse(newDeadline) <= Date.now()) throw new DatabaseError('22023');
        const scope = input.scope as 'link' | 'team' | 'cohort';
        const baseFilter = [
          isNull(contentSubmissionLinks.revokedAt),
          isNull(contentSubmissionLinks.submittedAt),
          lt(contentSubmissionLinks.expiresAt, newDeadline),
        ];
        if (scope === 'link') {
          const updated = await tx
            .update(contentSubmissionLinks)
            .set({ expiresAt: newDeadline })
            .where(and(...baseFilter, eq(contentSubmissionLinks.id, input.id as string)))
            .returning({ id: contentSubmissionLinks.id });
          return { changed: updated.length };
        }
        if (scope === 'team') {
          const updated = await tx
            .update(contentSubmissionLinks)
            .set({ expiresAt: newDeadline })
            .where(and(...baseFilter, eq(contentSubmissionLinks.teamId, input.id as string)))
            .returning({ id: contentSubmissionLinks.id });
          return { changed: updated.length };
        }
        const cohortTeams = await tx
          .select({ id: submissionTeams.id })
          .from(submissionTeams)
          .where(eq(submissionTeams.cohortId, Number(input.id)));
        if (!cohortTeams.length) return { changed: 0 };
        const updated = await tx
          .update(contentSubmissionLinks)
          .set({ expiresAt: newDeadline })
          .where(
            and(
              ...baseFilter,
              inArray(
                contentSubmissionLinks.teamId,
                cohortTeams.map((t) => t.id),
              ),
            ),
          )
          .returning({ id: contentSubmissionLinks.id });
        return { changed: updated.length };
      }

      // operation === 'issue'
      const kind = input.kind as ContentKind;
      let target = (input.targetId as number | null | undefined) ?? null;
      const newDeadline = input.expiresAt as string;
      if (Date.parse(newDeadline) <= Date.now()) throw new DatabaseError('22023');

      let team: { id: string; cohortId: number; projectId: number | null } | undefined;
      let member: { id: string; name: string } | undefined;
      if (kind !== 'organizer') {
        const teamRows = await tx
          .select({ id: submissionTeams.id, cohortId: submissionTeams.cohortId, projectId: submissionTeams.projectId })
          .from(submissionTeams)
          .where(eq(submissionTeams.id, input.teamId as string))
          .for('update')
          .limit(1);
        team = teamRows.at(0);
        if (!team) throw new DatabaseError('P0002');
      }
      if (kind === 'project') {
        if (target === null) target = team!.projectId;
        if (team!.projectId !== null && team!.projectId !== target) throw new DatabaseError('22023');
      } else if (kind === 'review') {
        const memberRows = await tx
          .select({ id: submissionTeamMembers.id, name: submissionTeamMembers.name })
          .from(submissionTeamMembers)
          .where(
            and(eq(submissionTeamMembers.id, input.memberId as string), eq(submissionTeamMembers.teamId, team!.id)),
          )
          .limit(1);
        member = memberRows.at(0);
        if (!member) throw new DatabaseError('P0002');
      }

      let base: ContentRecord | undefined;
      if (target !== null) {
        if (kind === 'project') {
          const locked = await tx
            .select({ id: projects.id })
            .from(projects)
            .where(eq(projects.id, target))
            .for('update')
            .limit(1);
          if (!locked.length) throw new DatabaseError('P0002');
        } else if (kind === 'review') {
          const locked = await tx
            .select({ id: reviews.id })
            .from(reviews)
            .where(eq(reviews.id, target))
            .for('update')
            .limit(1);
          if (!locked.length) throw new DatabaseError('P0002');
        } else {
          const locked = await tx
            .select({ id: organizers.id })
            .from(organizers)
            .where(and(eq(organizers.id, target), isNull(organizers.deletedAt)))
            .for('update')
            .limit(1);
          if (!locked.length) throw new DatabaseError('P0002');
        }
        const [published] = await readPublishedContentInTx(tx, kind, target);
        if (!published) throw new DatabaseError('P0002');
        base = published;
        if (kind === 'project') {
          const cohortCheck = await tx
            .select({ id: cohorts.id })
            .from(cohorts)
            .where(and(eq(cohorts.id, team!.cohortId), eq(cohorts.ordinal, base.cohort ?? -1)))
            .limit(1);
          if (!cohortCheck.length) throw new DatabaseError('22023');
        }
        if (kind === 'review' && (team!.projectId === null || base.projectId !== team!.projectId)) {
          throw new DatabaseError('22023');
        }
      }

      if (kind === 'project' && target !== null && team!.projectId === null) {
        await tx.update(submissionTeams).set({ projectId: target }).where(eq(submissionTeams.id, team!.id));
      }

      const pendingCondition =
        kind === 'project'
          ? eq(contentSubmissionLinks.teamId, team!.id)
          : kind === 'review'
            ? target !== null
              ? or(eq(contentSubmissionLinks.memberId, member!.id), eq(contentSubmissionLinks.reviewId, target))!
              : eq(contentSubmissionLinks.memberId, member!.id)
            : target !== null
              ? eq(contentSubmissionLinks.organizerId, target)
              : sql`false`;

      const existingPending = await tx
        .select({ id: contentSubmissionLinks.id })
        .from(contentSubmissionLinks)
        .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
        .where(
          and(
            eq(contentSubmissionLinks.kind, kind),
            isNotNull(contentSubmissionLinks.submittedAt),
            isNull(contentSubmissionDecisions.linkId),
            pendingCondition,
          ),
        )
        .limit(1);
      if (existingPending.length) throw new DatabaseError('23505');

      const [{ id: selectedLink }] = await tx
        .insert(contentSubmissionLinks)
        .values({
          tokenHash: input.tokenHash as string,
          issuedBy: actor,
          kind,
          teamId: team?.id ?? null,
          memberId: member?.id ?? null,
          projectId: kind === 'project' ? target : null,
          reviewId: kind === 'review' ? target : null,
          organizerId: kind === 'organizer' ? target : null,
          organizerPosition: kind === 'organizer' ? (base?.position ?? (input.position as string)) : null,
          organizerArchived: kind === 'organizer' ? (base?.isArchived ?? Boolean(input.archived)) : null,
          label: base?.name ?? member?.name ?? (input.label as string),
          baseRevisionId: base?.revisionId ?? null,
          expiresAt: newDeadline,
        })
        .returning({ id: contentSubmissionLinks.id });

      await tx.insert(contentSubmissionDrafts).values({ linkId: selectedLink });
      if (base) {
        await replaceSubmissionDraft(tx, selectedLink, kind, base as unknown as Record<string, unknown>);
      }
      const linkMap = await loadSubmissionLinksByIds(tx, [selectedLink]);
      return linkMap.get(selectedLink)!;
    }),
  );
}
