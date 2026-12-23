import 'server-only';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  lt,
  notExists,
  or,
  sql,
} from 'drizzle-orm';

import type { ContentKind } from './content-contract';
import { cmsDb, type CmsExecutor, DatabaseError, withDbError } from './db';
import { requireAdminRead } from './db-helpers';
import {
  cohorts,
  contentSubmissionDecisions,
  contentSubmissionDrafts,
  contentSubmissionLinks,
  contentSubmissionSessions,
  organizerRevisions,
  organizers,
  projectRevisionsFull,
  reviewRevisions,
  submissionPublicationJobs,
  submissionPublicationLinks,
  submissionTeamMembers,
  submissionTeams,
} from './schema';
import type {
  SubmissionContentMatch,
  SubmissionHistoryFilter,
  SubmissionJob,
  SubmissionLink,
  SubmissionOrganizerWorkspace,
  SubmissionView,
  SubmissionWorkspace,
} from './submission-contract';

export type SubmissionWaitingSummary = { total: number } & Record<ContentKind, number>;

const INT32_MAX = 2147483647;

function escapeLikePattern(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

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

function linkStateCondition(state: SubmissionLink['state'], nowIso: string) {
  const undecided = isNull(contentSubmissionDecisions.approved);
  const notRevoked = and(isNull(contentSubmissionLinks.revokedAt), isNull(organizers.deletedAt));
  const notSubmitted = isNull(contentSubmissionLinks.submittedAt);

  switch (state) {
    case 'published':
      return eq(contentSubmissionDecisions.approved, true);
    case 'rejected':
      return eq(contentSubmissionDecisions.approved, false);
    case 'revoked':
      return and(undecided, or(isNotNull(contentSubmissionLinks.revokedAt), isNotNull(organizers.deletedAt)));
    case 'submitted':
      return and(undecided, notRevoked, isNotNull(contentSubmissionLinks.submittedAt));
    case 'expired':
      return and(undecided, notRevoked, notSubmitted, lte(contentSubmissionLinks.expiresAt, nowIso));
    case 'editing':
      return and(
        undecided,
        notRevoked,
        notSubmitted,
        gt(contentSubmissionLinks.expiresAt, nowIso),
        gt(contentSubmissionDrafts.version, 0),
      );
    case 'issued':
      return and(
        undecided,
        notRevoked,
        notSubmitted,
        gt(contentSubmissionLinks.expiresAt, nowIso),
        lte(contentSubmissionDrafts.version, 0),
      );
  }
}

function mapSubmissionLinkRow(row: {
  id: string;
  kind: ContentKind;
  label: string;
  teamId: string | null;
  memberId: string | null;
  projectId: number | null;
  reviewId: number | null;
  organizerId: number | null;
  expiresAt: string;
  revokedAt: string | null;
  submittedAt: string | null;
  version: number;
  savedAt: string | null;
  organizerDeletedAt: string | null;
  cohort: number | null;
  teamNumber: number | null;
  approved: boolean | null;
  publishedId: number | null;
}): SubmissionLink {
  return {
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
  };
}

const submissionLinkSelectFields = {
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
};

function pendingLinkScopeCondition(cohortId: number | null) {
  const organizerCondition = and(eq(contentSubmissionLinks.kind, 'organizer'), isNull(organizers.deletedAt));
  return cohortId !== null ? or(eq(submissionTeams.cohortId, cohortId), organizerCondition) : organizerCondition;
}

function noDecisionSubquery(executor: CmsExecutor) {
  return notExists(
    executor
      .select({ one: sql`1` })
      .from(contentSubmissionDecisions)
      .where(eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id)),
  );
}

function noActivePublicationJobSubquery(executor: CmsExecutor) {
  return notExists(
    executor
      .select({ one: sql`1` })
      .from(submissionPublicationLinks)
      .innerJoin(submissionPublicationJobs, eq(submissionPublicationJobs.id, submissionPublicationLinks.jobId))
      .where(
        and(
          eq(submissionPublicationLinks.linkId, contentSubmissionLinks.id),
          inArray(submissionPublicationJobs.state, ['queued', 'processing']),
        ),
      ),
  );
}

export async function loadSubmissionLinksByIds(
  executor: CmsExecutor,
  ids: string[],
): Promise<Map<string, SubmissionLink>> {
  if (!ids.length) return new Map();
  const rows = await executor
    .select(submissionLinkSelectFields)
    .from(contentSubmissionLinks)
    .innerJoin(contentSubmissionDrafts, eq(contentSubmissionDrafts.linkId, contentSubmissionLinks.id))
    .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
    .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
    .leftJoin(cohorts, eq(cohorts.id, submissionTeams.cohortId))
    .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
    .where(inArray(contentSubmissionLinks.id, ids));

  return new Map(rows.map((row) => [row.id, mapSubmissionLinkRow(row)]));
}

async function queryWaitingSummary(executor: CmsExecutor, cohortId: number | null): Promise<SubmissionWaitingSummary> {
  const rows = await executor
    .select({
      kind: contentSubmissionLinks.kind,
      total: count(),
    })
    .from(contentSubmissionLinks)
    .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
    .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
    .where(
      and(
        isNotNull(contentSubmissionLinks.submittedAt),
        isNull(contentSubmissionLinks.revokedAt),
        pendingLinkScopeCondition(cohortId),
        noDecisionSubquery(executor),
        noActivePublicationJobSubquery(executor),
      ),
    )
    .groupBy(contentSubmissionLinks.kind);

  const summary: SubmissionWaitingSummary = { total: 0, project: 0, review: 0, organizer: 0 };
  for (const row of rows) {
    const value = Number(row.total);
    summary.total += value;
    summary[row.kind] += value;
  }
  return summary;
}

async function listPendingStatus(executor: CmsExecutor, cohortId: number | null) {
  return executor
    .select({
      id: contentSubmissionLinks.id,
      teamId: contentSubmissionLinks.teamId,
      createdAt: contentSubmissionLinks.createdAt,
      kind: contentSubmissionLinks.kind,
      organizerId: contentSubmissionLinks.organizerId,
      waiting: sql<boolean>`${noActivePublicationJobSubquery(executor)}`,
    })
    .from(contentSubmissionLinks)
    .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
    .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
    .where(
      and(
        isNotNull(contentSubmissionLinks.submittedAt),
        isNull(contentSubmissionLinks.revokedAt),
        pendingLinkScopeCondition(cohortId),
        noDecisionSubquery(executor),
      ),
    )
    .orderBy(desc(contentSubmissionLinks.createdAt), desc(contentSubmissionLinks.id));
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
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'content');
    return queryWaitingSummary(db, cohortId);
  });
}

export async function readOrganizerSubmissionHistory(
  actor: string,
  cohortNumber: number | null,
  filter: SubmissionHistoryFilter,
): Promise<SubmissionOrganizerWorkspace> {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'content');

    const nowIso = new Date().toISOString();
    const conditions = [eq(contentSubmissionLinks.kind, 'organizer')];
    if (filter.cursor) {
      conditions.push(
        or(
          lt(contentSubmissionLinks.createdAt, filter.cursor.at),
          and(eq(contentSubmissionLinks.createdAt, filter.cursor.at), lt(contentSubmissionLinks.id, filter.cursor.id)),
        )!,
      );
    }
    const normalizedSearch = filter.label ? filter.label.trim().normalize('NFC') : '';
    if (normalizedSearch) {
      conditions.push(ilike(contentSubmissionLinks.label, `%${escapeLikePattern(normalizedSearch)}%`));
    }
    if (filter.state) {
      const statePredicate = linkStateCondition(filter.state, nowIso);
      if (statePredicate) conditions.push(statePredicate);
    }

    const [cohortRows, rows] = await Promise.all([
      db
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(cohortNumber !== null ? eq(cohorts.ordinal, cohortNumber) : undefined)
        .orderBy(desc(cohorts.ordinal))
        .limit(1),
      db
        .select({
          ...submissionLinkSelectFields,
          createdAt: contentSubmissionLinks.createdAt,
        })
        .from(contentSubmissionLinks)
        .innerJoin(contentSubmissionDrafts, eq(contentSubmissionDrafts.linkId, contentSubmissionLinks.id))
        .leftJoin(organizers, eq(organizers.id, contentSubmissionLinks.organizerId))
        .leftJoin(submissionTeams, eq(submissionTeams.id, contentSubmissionLinks.teamId))
        .leftJoin(cohorts, eq(cohorts.id, submissionTeams.cohortId))
        .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
        .where(and(...conditions))
        .orderBy(desc(contentSubmissionLinks.createdAt), desc(contentSubmissionLinks.id))
        .limit(51),
    ]);

    const cohortId = cohortRows.at(0)?.id ?? null;
    const { total: waitingCount } = await queryWaitingSummary(db, cohortId);

    const page = rows.slice(0, 50);
    const last = rows.length > 50 ? page.at(-1) : undefined;
    return {
      view: 'organizers',
      cohortId,
      waitingCount,
      links: page.map(mapSubmissionLinkRow),
      nextCursor: last ? { at: last.createdAt, id: last.id } : null,
    };
  });
}

export async function readSubmissionWorkspace(
  actor: string,
  view: Exclude<SubmissionView, 'organizers'>,
  cohortNumber: number | null,
): Promise<SubmissionWorkspace> {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'content');
    const [cohortRows, allCohorts] = await Promise.all([
      db
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(cohortNumber !== null ? eq(cohorts.ordinal, cohortNumber) : undefined)
        .orderBy(desc(cohorts.ordinal))
        .limit(1),
      db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).orderBy(desc(cohorts.ordinal)),
    ]);
    const cohortId = cohortRows.at(0)?.id ?? null;

    if (view === 'approvals') {
      const pending = await listPendingStatus(db, cohortId);
      const waitingCount = summarizeWaiting(pending).total;
      const pendingIds = pending.map((p) => p.id);
      const teamIds = [...new Set(pending.map((p) => p.teamId).filter((id): id is string => id !== null))];
      const [linkMap, teams, jobLinkRows] = await Promise.all([
        loadSubmissionLinksByIds(db, pendingIds),
        cohortId !== null && teamIds.length
          ? db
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
          ? db
              .select({
                jobId: submissionPublicationJobs.id,
                state: submissionPublicationJobs.state,
                createdAt: submissionPublicationJobs.createdAt,
                linkId: submissionPublicationLinks.linkId,
              })
              .from(submissionPublicationJobs)
              .innerJoin(submissionPublicationLinks, eq(submissionPublicationLinks.jobId, submissionPublicationJobs.id))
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
        ? await db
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

    const [{ total: waitingCount }, teamRows] = await Promise.all([
      queryWaitingSummary(db, cohortId),
      cohortId !== null
        ? db
            .select({
              id: submissionTeams.id,
              number: submissionTeams.number,
              projectId: submissionTeams.projectId,
            })
            .from(submissionTeams)
            .where(eq(submissionTeams.cohortId, cohortId))
            .orderBy(asc(submissionTeams.number))
        : Promise.resolve([]),
    ]);
    const teamIds = teamRows.map((t) => t.id);
    const [memberRows, teamLinkRows] = teamIds.length
      ? await Promise.all([
          db
            .select({
              id: submissionTeamMembers.id,
              teamId: submissionTeamMembers.teamId,
              name: submissionTeamMembers.name,
              position: submissionTeamMembers.position,
            })
            .from(submissionTeamMembers)
            .where(inArray(submissionTeamMembers.teamId, teamIds))
            .orderBy(asc(submissionTeamMembers.name), asc(submissionTeamMembers.id)),
          db
            .select({ id: contentSubmissionLinks.id })
            .from(contentSubmissionLinks)
            .where(inArray(contentSubmissionLinks.teamId, teamIds))
            .orderBy(desc(contentSubmissionLinks.createdAt), desc(contentSubmissionLinks.id)),
        ])
      : [[], []];

    const linkMap = await loadSubmissionLinksByIds(
      db,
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
  });
}

export async function searchSubmissionContent(
  actor: string,
  options: { kind: ContentKind; query: string; cohort?: number },
): Promise<SubmissionContentMatch[]> {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'content');
    const term = options.query.trim().normalize('NFC');
    const parsedId = /^\d+$/.test(term) ? Number(term) : NaN;
    const exactId = Number.isInteger(parsedId) && parsedId >= 0 && parsedId <= INT32_MAX ? parsedId : null;
    const likePattern = term ? `%${escapeLikePattern(term)}%` : null;

    if (options.kind === 'project') {
      const conditions = [eq(projectRevisionsFull.state, 'published')];
      if (options.cohort !== undefined) conditions.push(eq(cohorts.ordinal, options.cohort));
      if (likePattern) {
        conditions.push(
          exactId !== null
            ? or(eq(projectRevisionsFull.parentId, exactId), ilike(projectRevisionsFull.name, likePattern))!
            : ilike(projectRevisionsFull.name, likePattern),
        );
      }
      const rows = await db
        .select({ id: projectRevisionsFull.parentId, name: projectRevisionsFull.name, cohort: cohorts.ordinal })
        .from(projectRevisionsFull)
        .innerJoin(cohorts, eq(cohorts.id, projectRevisionsFull.cohortId))
        .where(and(...conditions))
        .orderBy(asc(projectRevisionsFull.parentId))
        .limit(20);
      return rows.map((item) => ({ id: item.id, name: item.name, cohort: item.cohort ?? null }));
    }

    if (options.kind === 'review') {
      const conditions = [eq(reviewRevisions.state, 'published')];
      if (options.cohort !== undefined) conditions.push(eq(cohorts.ordinal, options.cohort));
      if (likePattern) {
        conditions.push(
          exactId !== null
            ? or(eq(reviewRevisions.parentId, exactId), ilike(reviewRevisions.name, likePattern))!
            : ilike(reviewRevisions.name, likePattern),
        );
      }
      const rows = await db
        .select({ id: reviewRevisions.parentId, name: reviewRevisions.name, cohort: cohorts.ordinal })
        .from(reviewRevisions)
        .leftJoin(cohorts, eq(cohorts.id, reviewRevisions.cohortId))
        .where(and(...conditions))
        .orderBy(asc(reviewRevisions.parentId))
        .limit(20);
      return rows.map((item) => ({ id: item.id, name: item.name, cohort: item.cohort ?? null }));
    }

    const conditions = [eq(organizerRevisions.state, 'published')];
    if (likePattern) {
      conditions.push(
        exactId !== null
          ? or(eq(organizerRevisions.parentId, exactId), ilike(organizerRevisions.name, likePattern))!
          : ilike(organizerRevisions.name, likePattern),
      );
    }
    const rows = await db
      .select({ id: organizerRevisions.parentId, name: organizerRevisions.name })
      .from(organizerRevisions)
      .where(and(...conditions))
      .orderBy(asc(organizerRevisions.parentId))
      .limit(20);
    return rows.map((item) => ({ id: item.id, name: item.name }));
  });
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
          eq(contentSubmissionLinks.id, linkId),
          gt(contentSubmissionSessions.expiresAt, new Date().toISOString()),
        ),
      )
      .limit(1),
  );
  const row = rows.at(0);
  if (!row) throw new DatabaseError('P0002');
  return row.tokenHash;
}
