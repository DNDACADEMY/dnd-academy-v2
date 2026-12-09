import 'server-only';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import type { ContentKind, ContentRecord } from './content-contract';
import { loadContentData, readPublishedContentInTx } from './content-repository';
import { cmsDb, type CmsExecutor, withDbError } from './db';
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
  organizerRevisions,
  organizers,
  projectRevisionsFull,
  projects,
  reviewRevisions,
  reviews,
  submissionPublicationJobs,
  submissionPublicationLinks,
  submissionTeamMembers,
  submissionTeams,
} from './schema';
import type {
  Submission,
  SubmissionContentMatch,
  SubmissionHistoryFilter,
  SubmissionJob,
  SubmissionLink,
  SubmissionOrganizerWorkspace,
  SubmissionView,
  SubmissionWorkspace,
} from './submission-contract';
import { DatabaseError } from './supabase';

export type SubmissionWaitingSummary = { total: number } & Record<ContentKind, number>;

function computeLinkState(row: {
  approved: boolean | null;
  revokedAt: string | null;
  organizerDeletedAt: string | null;
  submittedAt: string | null;
  expiresAt: string;
  version: number;
}): SubmissionLink['state'] {
  if (row.approved === true) return 'published';
  if (row.approved === false) return 'rejected';
  if (row.revokedAt !== null || row.organizerDeletedAt !== null) return 'revoked';
  if (row.submittedAt !== null) return 'submitted';
  if (Date.parse(row.expiresAt) <= Date.now()) return 'expired';
  if (row.version > 0) return 'editing';
  return 'issued';
}

export async function loadSubmissionLinksByIds(
  executor: CmsExecutor,
  ids: string[],
): Promise<Map<string, SubmissionLink>> {
  if (!ids.length) return new Map();
  const rows = await executor
    .select({
      id: contentSubmissionLinks.id,
      kind: contentSubmissionLinks.kind,
      label: contentSubmissionLinks.label,
      teamId: contentSubmissionLinks.teamId,
      memberId: contentSubmissionLinks.memberId,
      projectId: contentSubmissionLinks.projectId,
      reviewId: contentSubmissionLinks.reviewId,
      organizerId: contentSubmissionLinks.organizerId,
      expiresAt: contentSubmissionLinks.expiresAt,
      revokedAt: contentSubmissionLinks.revokedAt,
      submittedAt: contentSubmissionLinks.submittedAt,
      version: contentSubmissionDrafts.version,
      savedAt: contentSubmissionDrafts.savedAt,
      organizerDeletedAt: organizers.deletedAt,
      cohort: cohorts.ordinal,
      teamNumber: submissionTeams.number,
      approved: contentSubmissionDecisions.approved,
      publishedId: contentSubmissionDecisions.contentId,
    })
    .from(contentSubmissionLinks)
    .innerJoin(contentSubmissionDrafts, eq(contentSubmissionDrafts.linkId, contentSubmissionLinks.id))
    .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
    .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
    .leftJoin(cohorts, eq(cohorts.id, submissionTeams.cohortId))
    .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
    .where(inArray(contentSubmissionLinks.id, ids));

  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        kind: row.kind,
        label: row.label,
        teamId: row.teamId,
        memberId: row.memberId,
        targetId: row.projectId ?? row.reviewId ?? row.organizerId ?? null,
        expiresAt: row.expiresAt,
        version: row.version,
        savedAt: row.savedAt,
        state: computeLinkState(row),
        cohort: row.cohort,
        teamNumber: row.teamNumber,
        publishedId: row.publishedId,
      } satisfies SubmissionLink,
    ]),
  );
}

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

async function listPendingStatus(executor: CmsExecutor, cohortId: number | null) {
  const teamLinks =
    cohortId !== null
      ? await executor
          .select({
            id: contentSubmissionLinks.id,
            teamId: contentSubmissionLinks.teamId,
            createdAt: contentSubmissionLinks.createdAt,
            kind: contentSubmissionLinks.kind,
            organizerId: contentSubmissionLinks.organizerId,
          })
          .from(submissionTeams)
          .innerJoin(contentSubmissionLinks, eq(contentSubmissionLinks.teamId, submissionTeams.id))
          .where(
            and(
              eq(submissionTeams.cohortId, cohortId),
              isNotNull(contentSubmissionLinks.submittedAt),
              isNull(contentSubmissionLinks.revokedAt),
            ),
          )
      : [];

  const organizerLinks = await executor
    .select({
      id: contentSubmissionLinks.id,
      teamId: contentSubmissionLinks.teamId,
      createdAt: contentSubmissionLinks.createdAt,
      kind: contentSubmissionLinks.kind,
      organizerId: contentSubmissionLinks.organizerId,
    })
    .from(contentSubmissionLinks)
    .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
    .where(
      and(
        eq(contentSubmissionLinks.kind, 'organizer'),
        isNotNull(contentSubmissionLinks.submittedAt),
        isNull(contentSubmissionLinks.revokedAt),
        isNull(organizers.deletedAt),
      ),
    );

  const candidates = [...teamLinks, ...organizerLinks];
  if (!candidates.length) return [];

  const candidateIds = candidates.map((c) => c.id);
  const [decisions, activeJobs] = await Promise.all([
    executor
      .select({ linkId: contentSubmissionDecisions.linkId })
      .from(contentSubmissionDecisions)
      .where(inArray(contentSubmissionDecisions.linkId, candidateIds)),
    executor
      .select({ linkId: submissionPublicationLinks.linkId })
      .from(submissionPublicationLinks)
      .innerJoin(submissionPublicationJobs, eq(submissionPublicationJobs.id, submissionPublicationLinks.jobId))
      .where(
        and(
          inArray(submissionPublicationLinks.linkId, candidateIds),
          inArray(submissionPublicationJobs.state, ['queued', 'processing']),
        ),
      ),
  ]);

  const decidedSet = new Set(decisions.map((d) => d.linkId));
  const activeJobSet = new Set(activeJobs.map((j) => j.linkId));
  return candidates
    .filter((c) => !decidedSet.has(c.id))
    .map((c) => ({ ...c, waiting: !activeJobSet.has(c.id) }))
    .sort((a, b) => (b.createdAt === a.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt)));
}

function summarizeWaiting(pending: { kind: ContentKind; waiting: boolean }[]): SubmissionWaitingSummary {
  const summary: SubmissionWaitingSummary = { total: 0, project: 0, review: 0, organizer: 0 };
  for (const item of pending) {
    if (!item.waiting) continue;
    summary.total += 1;
    summary[item.kind] += 1;
  }
  return summary;
}

export async function readPendingSubmissionCount(
  actor: string,
  cohortId: number | null,
): Promise<SubmissionWaitingSummary> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      return summarizeWaiting(await listPendingStatus(tx, cohortId));
    }),
  );
}

export async function readOrganizerSubmissionHistory(
  actor: string,
  cohortNumber: number | null,
  filter: SubmissionHistoryFilter,
): Promise<SubmissionOrganizerWorkspace> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const cohortRows = await tx
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(cohortNumber !== null ? eq(cohorts.ordinal, cohortNumber) : undefined)
        .orderBy(desc(cohorts.ordinal))
        .limit(1);
      const cohortId = cohortRows.at(0)?.id ?? null;
      const waitingCount = summarizeWaiting(await listPendingStatus(tx, cohortId)).total;

      const conditions = [eq(contentSubmissionLinks.kind, 'organizer')];
      if (filter.cursor) {
        conditions.push(
          or(
            lt(contentSubmissionLinks.createdAt, filter.cursor.at),
            and(
              eq(contentSubmissionLinks.createdAt, filter.cursor.at),
              lt(contentSubmissionLinks.id, filter.cursor.id),
            ),
          )!,
        );
      }

      const rawRows = await tx
        .select({
          id: contentSubmissionLinks.id,
          createdAt: contentSubmissionLinks.createdAt,
          label: contentSubmissionLinks.label,
        })
        .from(contentSubmissionLinks)
        .where(and(...conditions))
        .orderBy(desc(contentSubmissionLinks.createdAt), desc(contentSubmissionLinks.id));

      const normalizedSearch = filter.label ? filter.label.trim().normalize('NFC').toLowerCase() : null;
      const candidateIds = rawRows
        .filter((row) => !normalizedSearch || row.label.normalize('NFC').toLowerCase().includes(normalizedSearch))
        .map((row) => row.id);

      const linkMap = await loadSubmissionLinksByIds(tx, candidateIds);
      const filtered: { link: SubmissionLink; createdAt: string }[] = [];
      for (const row of rawRows) {
        const link = linkMap.get(row.id);
        if (!link) continue;
        if (filter.state && link.state !== filter.state) continue;
        filtered.push({ link, createdAt: row.createdAt });
        if (filtered.length === 51) break;
      }

      const page = filtered.slice(0, 50);
      const last = filtered.length > 50 ? page.at(-1) : undefined;
      return {
        view: 'organizers',
        cohortId,
        waitingCount,
        links: page.map(({ link }) => link),
        nextCursor: last ? { at: last.createdAt, id: last.link.id } : null,
      };
    }),
  );
}

export async function readSubmissionWorkspace(
  actor: string,
  view: Exclude<SubmissionView, 'organizers'>,
  cohortNumber: number | null,
): Promise<SubmissionWorkspace> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const [cohortRows, allCohorts] = await Promise.all([
        tx
          .select({ id: cohorts.id })
          .from(cohorts)
          .where(cohortNumber !== null ? eq(cohorts.ordinal, cohortNumber) : undefined)
          .orderBy(desc(cohorts.ordinal))
          .limit(1),
        tx.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).orderBy(desc(cohorts.ordinal)),
      ]);
      const cohortId = cohortRows.at(0)?.id ?? null;
      const pending = await listPendingStatus(tx, cohortId);
      const waitingCount = summarizeWaiting(pending).total;

      if (view === 'approvals') {
        const pendingIds = pending.map((p) => p.id);
        const teamIds = [...new Set(pending.map((p) => p.teamId).filter((id): id is string => id !== null))];
        const [linkMap, teams, jobLinkRows] = await Promise.all([
          loadSubmissionLinksByIds(tx, pendingIds),
          cohortId !== null && teamIds.length
            ? tx
                .select({
                  id: submissionTeams.id,
                  number: submissionTeams.number,
                  projectId: submissionTeams.projectId,
                })
                .from(submissionTeams)
                .where(and(eq(submissionTeams.cohortId, cohortId), inArray(submissionTeams.id, teamIds)))
                .orderBy(asc(submissionTeams.number))
            : Promise.resolve([]),
          pendingIds.length
            ? tx
                .select({
                  jobId: submissionPublicationJobs.id,
                  state: submissionPublicationJobs.state,
                  createdAt: submissionPublicationJobs.createdAt,
                  linkId: submissionPublicationLinks.linkId,
                })
                .from(submissionPublicationJobs)
                .innerJoin(
                  submissionPublicationLinks,
                  eq(submissionPublicationLinks.jobId, submissionPublicationJobs.id),
                )
                .where(
                  and(
                    sql`${submissionPublicationJobs.state} <> 'published'`,
                    inArray(submissionPublicationLinks.linkId, pendingIds),
                  ),
                )
                .orderBy(desc(submissionPublicationJobs.createdAt), asc(submissionPublicationLinks.linkId))
            : Promise.resolve([]),
        ]);

        const jobIds = [...new Set(jobLinkRows.map((r) => r.jobId))];
        const allJobLinks = jobIds.length
          ? await tx
              .select({ jobId: submissionPublicationLinks.jobId, linkId: submissionPublicationLinks.linkId })
              .from(submissionPublicationLinks)
              .where(inArray(submissionPublicationLinks.jobId, jobIds))
              .orderBy(asc(submissionPublicationLinks.linkId))
          : [];
        const linksByJob = new Map<string, string[]>();
        for (const row of allJobLinks) {
          const list = linksByJob.get(row.jobId) ?? [];
          list.push(row.linkId);
          linksByJob.set(row.jobId, list);
        }
        const seenJobs = new Set<string>();
        const jobs: SubmissionJob[] = [];
        for (const row of jobLinkRows) {
          if (seenJobs.has(row.jobId)) continue;
          seenJobs.add(row.jobId);
          jobs.push({
            id: row.jobId,
            state: row.state as SubmissionJob['state'],
            linkIds: linksByJob.get(row.jobId) ?? [],
          });
        }

        return {
          view: 'approvals',
          cohortId,
          waitingCount,
          cohorts: allCohorts,
          teams: teams.map((t) => ({ ...t, members: [] })),
          links: pendingIds.map((id) => linkMap.get(id)!).filter(Boolean),
          jobs,
        };
      }

      const teamRows =
        cohortId !== null
          ? await tx
              .select({
                id: submissionTeams.id,
                number: submissionTeams.number,
                projectId: submissionTeams.projectId,
              })
              .from(submissionTeams)
              .where(eq(submissionTeams.cohortId, cohortId))
              .orderBy(asc(submissionTeams.number))
          : [];
      const teamIds = teamRows.map((t) => t.id);
      const [memberRows, teamLinkRows] = teamIds.length
        ? await Promise.all([
            tx
              .select({
                id: submissionTeamMembers.id,
                teamId: submissionTeamMembers.teamId,
                name: submissionTeamMembers.name,
                position: submissionTeamMembers.position,
              })
              .from(submissionTeamMembers)
              .where(inArray(submissionTeamMembers.teamId, teamIds))
              .orderBy(asc(submissionTeamMembers.name), asc(submissionTeamMembers.id)),
            tx
              .select({ id: contentSubmissionLinks.id })
              .from(contentSubmissionLinks)
              .where(inArray(contentSubmissionLinks.teamId, teamIds))
              .orderBy(desc(contentSubmissionLinks.createdAt), desc(contentSubmissionLinks.id)),
          ])
        : [[], []];

      const linkMap = await loadSubmissionLinksByIds(
        tx,
        teamLinkRows.map((r) => r.id),
      );
      const membersByTeam = new Map<string, { id: string; name: string; position: string }[]>();
      for (const m of memberRows) {
        const list = membersByTeam.get(m.teamId) ?? [];
        list.push({ id: m.id, name: m.name, position: m.position });
        membersByTeam.set(m.teamId, list);
      }

      return {
        view: 'teams',
        cohortId,
        waitingCount,
        cohorts: allCohorts,
        teams: teamRows.map((t) => ({ ...t, members: membersByTeam.get(t.id) ?? [] })),
        links: teamLinkRows.map((r) => linkMap.get(r.id)!).filter(Boolean),
        jobs: [],
      };
    }),
  );
}

export async function searchSubmissionContent(
  actor: string,
  options: { kind: ContentKind; query: string; cohort?: number },
): Promise<SubmissionContentMatch[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const term = options.query.normalize('NFC').toLowerCase();
      let candidates: { id: number; name: string; cohort?: number | null }[];
      if (options.kind === 'project') {
        candidates = await tx
          .select({ id: projectRevisionsFull.parentId, name: projectRevisionsFull.name, cohort: cohorts.ordinal })
          .from(projectRevisionsFull)
          .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
          .where(
            options.cohort !== undefined
              ? and(eq(projectRevisionsFull.state, 'published'), eq(cohorts.ordinal, options.cohort))
              : eq(projectRevisionsFull.state, 'published'),
          )
          .orderBy(asc(projectRevisionsFull.parentId));
      } else if (options.kind === 'review') {
        candidates = await tx
          .select({ id: reviewRevisions.parentId, name: reviewRevisions.name, cohort: cohorts.ordinal })
          .from(reviewRevisions)
          .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
          .where(
            options.cohort !== undefined
              ? and(eq(reviewRevisions.state, 'published'), eq(cohorts.ordinal, options.cohort))
              : eq(reviewRevisions.state, 'published'),
          )
          .orderBy(asc(reviewRevisions.parentId));
      } else {
        candidates = await tx
          .select({ id: organizerRevisions.parentId, name: organizerRevisions.name })
          .from(organizerRevisions)
          .where(eq(organizerRevisions.state, 'published'))
          .orderBy(asc(organizerRevisions.parentId));
      }

      return candidates
        .filter((item) => String(item.id) === term || item.name.normalize('NFC').toLowerCase().includes(term))
        .slice(0, 20)
        .map((item) =>
          options.kind === 'organizer'
            ? { id: item.id, name: item.name }
            : { id: item.id, name: item.name, cohort: item.cohort ?? null },
        );
    }),
  );
}

export async function readSubmissionSessionCredential(linkId: string, sessionDigest: string): Promise<string> {
  const rows = await withDbError(() =>
    cmsDb()
      .select({ tokenHash: contentSubmissionLinks.tokenHash })
      .from(contentSubmissionSessions)
      .innerJoin(contentSubmissionLinks, eq(contentSubmissionLinks.id, contentSubmissionSessions.linkId))
      .where(
        and(
          eq(contentSubmissionSessions.sessionHash, sessionDigest),
          eq(contentSubmissionSessions.linkId, linkId),
          gt(contentSubmissionSessions.expiresAt, new Date().toISOString()),
        ),
      )
      .limit(1),
  );
  const row = rows.at(0);
  if (!row) throw new DatabaseError('P0002');
  return row.tokenHash;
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
