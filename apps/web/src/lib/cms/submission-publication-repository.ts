import 'server-only';
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';

import {
  loadContentData,
  readEditableContentInTx,
  readPublishedContentInTx,
  writeContentRecordInTx,
} from './content-repository';
import { cmsDb, type CmsExecutor, withDbError } from './db';
import { requireAdmin } from './db-helpers';
import {
  cohorts,
  contentSubmissionDecisions,
  contentSubmissionLinks,
  organizers,
  projects,
  reviews,
  submissionPublicationAssets,
  submissionPublicationJobs,
  submissionPublicationLinks,
  submissionTeams,
} from './schema';
import type { Submission, SubmissionJob, SubmissionPublication } from './submission-contract';
import type { ReviewRow } from './submission-publication-plan';
import { loadSubmissionSnapshot } from './submission-repository';
import { DatabaseError } from './supabase';

export type ClaimedSubmissionJob = {
  id: string;
  actor: string;
  state: 'processing';
  fingerprint: string;
  linkIds: string[];
  assets: Record<string, string>;
};

async function readReviewInTx(tx: CmsExecutor, linkIds: string[]): Promise<ReviewRow[]> {
  if (!linkIds.length || linkIds.length > 101 || new Set(linkIds).size !== linkIds.length) {
    throw new DatabaseError('22023');
  }
  const rows = await tx
    .select({
      id: contentSubmissionLinks.id,
      kind: contentSubmissionLinks.kind,
      baseRevisionId: contentSubmissionLinks.baseRevisionId,
      projectId: contentSubmissionLinks.projectId,
      reviewId: contentSubmissionLinks.reviewId,
      organizerId: contentSubmissionLinks.organizerId,
      organizerArchived: contentSubmissionLinks.organizerArchived,
    })
    .from(contentSubmissionLinks)
    .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
    .where(
      and(
        inArray(contentSubmissionLinks.id, linkIds),
        isNotNull(contentSubmissionLinks.submittedAt),
        isNull(contentSubmissionDecisions.linkId),
      ),
    );
  if (rows.length !== linkIds.length) throw new DatabaseError('40001');

  rows.sort((a, b) => {
    const aProj = a.kind === 'project' ? 0 : 1;
    const bProj = b.kind === 'project' ? 0 : 1;
    return aProj !== bProj ? aProj - bProj : a.id.localeCompare(b.id);
  });

  return Promise.all(
    rows.map(async (row) => {
      const targetId = row.projectId ?? row.reviewId ?? row.organizerId ?? null;
      const [submission, base, currentRows, editorRows] = await Promise.all([
        loadSubmissionSnapshot(tx, row.id),
        row.baseRevisionId !== null ? loadContentData(tx, row.kind, row.baseRevisionId) : Promise.resolve(null),
        targetId !== null ? readPublishedContentInTx(tx, row.kind, targetId) : Promise.resolve([]),
        targetId !== null ? readEditableContentInTx(tx, row.kind, targetId) : Promise.resolve([]),
      ]);
      return {
        submission,
        base,
        current: currentRows.at(0) ?? null,
        editor: editorRows.at(0) ?? null,
        archived: row.organizerArchived,
      };
    }),
  );
}

export async function readAdminSubmissionReview(actor: string, linkIds: string[]): Promise<ReviewRow[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      return readReviewInTx(tx, linkIds);
    }),
  );
}

export async function rejectSubmissionRecord(actor: string, linkId: string) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const locked = await tx
        .select({ id: contentSubmissionLinks.id })
        .from(contentSubmissionLinks)
        .where(and(eq(contentSubmissionLinks.id, linkId), isNotNull(contentSubmissionLinks.submittedAt)))
        .for('update')
        .limit(1);
      if (!locked.length) throw new DatabaseError('22023');
      await tx.insert(contentSubmissionDecisions).values({ linkId, actor, approved: false });
    }),
  );
}

export async function readSubmissionPublicationRecord(
  actor: string,
  jobId: string,
): Promise<SubmissionPublication | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const jobRows = await tx
        .select({ state: submissionPublicationJobs.state })
        .from(submissionPublicationJobs)
        .where(eq(submissionPublicationJobs.id, jobId))
        .limit(1);
      const job = jobRows.at(0);
      if (!job) return null;
      if (job.state !== 'published') {
        return { state: job.state as SubmissionPublication['state'], published: [] };
      }
      const published = await tx
        .select({ id: contentSubmissionDecisions.contentId, kind: contentSubmissionLinks.kind })
        .from(submissionPublicationLinks)
        .innerJoin(contentSubmissionLinks, eq(contentSubmissionLinks.id, submissionPublicationLinks.linkId))
        .innerJoin(
          contentSubmissionDecisions,
          and(
            eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id),
            eq(contentSubmissionDecisions.approved, true),
          ),
        )
        .where(eq(submissionPublicationLinks.jobId, jobId))
        .orderBy(asc(contentSubmissionLinks.kind), asc(contentSubmissionLinks.id));
      return {
        state: 'published',
        published: published
          .filter((p): p is { id: number; kind: Submission['kind'] } => p.id !== null)
          .map(({ id, kind }) => ({ id, kind })),
      };
    }),
  );
}

export async function queueReviewedSubmissionPublication(input: {
  actor: string;
  selectedTeam: string | null;
  linkIds: string[];
  fingerprint: string;
  expectedVersions: Record<string, [number | null, number | null, number | null]>;
}): Promise<string> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, input.actor, 'content');
      const sortedIds = [...input.linkIds].sort();
      if (input.selectedTeam !== null) {
        const teamLocked = await tx
          .select({ id: submissionTeams.id })
          .from(submissionTeams)
          .where(eq(submissionTeams.id, input.selectedTeam))
          .for('update')
          .limit(1);
        if (!teamLocked.length) throw new DatabaseError('40001');

        const teamLinks = await tx
          .select({ id: contentSubmissionLinks.id, submittedAt: contentSubmissionLinks.submittedAt })
          .from(contentSubmissionLinks)
          .leftJoin(contentSubmissionDecisions, eq(contentSubmissionDecisions.linkId, contentSubmissionLinks.id))
          .where(
            and(
              eq(contentSubmissionLinks.teamId, input.selectedTeam),
              isNull(contentSubmissionLinks.revokedAt),
              isNull(contentSubmissionDecisions.linkId),
            ),
          )
          .orderBy(asc(contentSubmissionLinks.id))
          .for('update');

        const submittedIds = teamLinks.filter((l) => l.submittedAt !== null).map((l) => l.id);
        const activeJobLinks = submittedIds.length
          ? await tx
              .select({ linkId: submissionPublicationLinks.linkId })
              .from(submissionPublicationLinks)
              .innerJoin(submissionPublicationJobs, eq(submissionPublicationJobs.id, submissionPublicationLinks.jobId))
              .where(
                and(
                  inArray(submissionPublicationLinks.linkId, submittedIds),
                  inArray(submissionPublicationJobs.state, ['queued', 'processing']),
                ),
              )
          : [];
        const activeSet = new Set(activeJobLinks.map((r) => r.linkId));
        const inputSet = new Set(sortedIds);
        const eligible = submittedIds.filter((id) => inputSet.has(id) || !activeSet.has(id)).sort();
        if (JSON.stringify(eligible) !== JSON.stringify(sortedIds)) throw new DatabaseError('40001');
      } else {
        if (sortedIds.length !== 1) throw new DatabaseError('22023');
        const locked = await tx
          .select({ id: contentSubmissionLinks.id })
          .from(contentSubmissionLinks)
          .where(
            and(
              eq(contentSubmissionLinks.id, sortedIds[0]),
              eq(contentSubmissionLinks.kind, 'organizer'),
              isNull(contentSubmissionLinks.revokedAt),
            ),
          )
          .for('update')
          .limit(1);
        if (!locked.length) throw new DatabaseError('40001');
      }

      const reviews = await readReviewInTx(tx, sortedIds);
      const actualVersions = Object.fromEntries(
        reviews.map((r) => [
          r.submission.id,
          [r.current?.revisionId ?? null, r.editor?.revisionId ?? null, r.editor?.editNumber ?? null],
        ]),
      );
      for (const id of sortedIds) {
        if (JSON.stringify(actualVersions[id]) !== JSON.stringify(input.expectedVersions[id])) {
          throw new DatabaseError('40001');
        }
      }

      const existingJobs = await tx
        .select({
          id: submissionPublicationJobs.id,
          fingerprint: submissionPublicationJobs.fingerprint,
          state: submissionPublicationJobs.state,
        })
        .from(submissionPublicationJobs)
        .innerJoin(submissionPublicationLinks, eq(submissionPublicationLinks.jobId, submissionPublicationJobs.id))
        .where(
          and(
            inArray(submissionPublicationLinks.linkId, sortedIds),
            inArray(submissionPublicationJobs.state, ['queued', 'processing']),
          ),
        );

      for (const job of existingJobs) {
        if (job.fingerprint === input.fingerprint) {
          const jobLinks = await tx
            .select({ linkId: submissionPublicationLinks.linkId })
            .from(submissionPublicationLinks)
            .where(eq(submissionPublicationLinks.jobId, job.id))
            .orderBy(asc(submissionPublicationLinks.linkId));
          if (JSON.stringify(jobLinks.map((l) => l.linkId)) === JSON.stringify(sortedIds)) {
            return job.id;
          }
        }
      }
      if (existingJobs.length) throw new DatabaseError('40001');

      const [{ id: jobId }] = await tx
        .insert(submissionPublicationJobs)
        .values({ actor: input.actor, fingerprint: input.fingerprint })
        .returning({ id: submissionPublicationJobs.id });
      await tx.insert(submissionPublicationLinks).values(sortedIds.map((linkId) => ({ jobId, linkId })));
      return jobId;
    }),
  );
}

export async function claimSubmissionPublication(
  selectedJob: string | null,
  worker: string,
): Promise<ClaimedSubmissionJob | Pick<SubmissionJob, 'state'> | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const nowIso = new Date().toISOString();
      const jobRows = await tx
        .select()
        .from(submissionPublicationJobs)
        .where(
          and(
            selectedJob ? eq(submissionPublicationJobs.id, selectedJob) : undefined,
            or(
              eq(submissionPublicationJobs.state, 'queued'),
              and(eq(submissionPublicationJobs.state, 'processing'), lte(submissionPublicationJobs.leaseUntil, nowIso)),
            ),
          ),
        )
        .orderBy(asc(submissionPublicationJobs.createdAt))
        .limit(1)
        .for('update', { skipLocked: true });

      const job = jobRows.at(0);
      if (!job) {
        if (!selectedJob) return null;
        const existing = await tx
          .select({ state: submissionPublicationJobs.state })
          .from(submissionPublicationJobs)
          .where(eq(submissionPublicationJobs.id, selectedJob))
          .limit(1);
        const state = existing.at(0)?.state as SubmissionJob['state'] | undefined;
        return state ? { state } : null;
      }

      if (job.attempts >= 3) {
        await tx
          .update(submissionPublicationJobs)
          .set({ state: 'failed', claim: null, leaseUntil: null })
          .where(eq(submissionPublicationJobs.id, job.id));
        return { state: 'failed' };
      }

      await tx
        .update(submissionPublicationJobs)
        .set({
          state: 'processing',
          claim: worker,
          leaseUntil: new Date(Date.now() + 75_000).toISOString(),
          attempts: job.attempts + 1,
        })
        .where(eq(submissionPublicationJobs.id, job.id));

      const [linkRows, assetRows] = await Promise.all([
        tx
          .select({ linkId: submissionPublicationLinks.linkId })
          .from(submissionPublicationLinks)
          .where(eq(submissionPublicationLinks.jobId, job.id))
          .orderBy(asc(submissionPublicationLinks.linkId)),
        tx
          .select({ sourceId: submissionPublicationAssets.sourceId, publicId: submissionPublicationAssets.publicId })
          .from(submissionPublicationAssets)
          .where(eq(submissionPublicationAssets.jobId, job.id)),
      ]);

      return {
        id: job.id,
        state: 'processing',
        actor: job.actor,
        fingerprint: job.fingerprint,
        linkIds: linkRows.map((l) => l.linkId),
        assets: Object.fromEntries(assetRows.map((a) => [a.sourceId, a.publicId])),
      };
    }),
  );
}

export async function advanceSubmissionPublication(
  selectedJob: string,
  worker: string,
  options: {
    sourceAsset?: string;
    publicAsset?: string;
    items?: {
      linkId: string;
      kind: Submission['kind'];
      input: Record<string, unknown>;
      expectedRevision: number | null;
      expectedEdit: number | null;
      expectedLive: number | null;
      restoreDraft?: Record<string, unknown> | null;
    }[];
    failure?: boolean;
  },
): Promise<{ id: number; kind: Submission['kind'] }[] | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const jobRows = await tx
        .select()
        .from(submissionPublicationJobs)
        .where(eq(submissionPublicationJobs.id, selectedJob))
        .for('update')
        .limit(1);
      const job = jobRows.at(0);
      if (!job) throw new DatabaseError('P0002');
      if (job.claim !== worker || !job.leaseUntil || Date.parse(job.leaseUntil) <= Date.now()) {
        throw new DatabaseError('40001');
      }

      if (options.failure) {
        await tx
          .update(submissionPublicationJobs)
          .set({ state: 'failed', claim: null, leaseUntil: null })
          .where(eq(submissionPublicationJobs.id, job.id));
        return null;
      }

      if (options.items) {
        const jobLinks = await tx
          .select({ linkId: submissionPublicationLinks.linkId })
          .from(submissionPublicationLinks)
          .where(eq(submissionPublicationLinks.jobId, job.id))
          .orderBy(asc(submissionPublicationLinks.linkId));
        const itemIds = options.items.map((i) => i.linkId).sort();
        if (JSON.stringify(itemIds) !== JSON.stringify(jobLinks.map((l) => l.linkId))) {
          throw new DatabaseError('22023');
        }

        const assetRows = await tx
          .select({ sourceId: submissionPublicationAssets.sourceId, publicId: submissionPublicationAssets.publicId })
          .from(submissionPublicationAssets)
          .where(eq(submissionPublicationAssets.jobId, job.id));
        const publicAssets = Object.fromEntries(assetRows.map((a) => [a.sourceId, a.publicId]));

        await requireAdmin(tx, job.actor, 'content');
        const sortedItems = [...options.items].sort((a, b) => {
          const aProj = a.kind === 'project' ? 0 : 1;
          const bProj = b.kind === 'project' ? 0 : 1;
          return aProj !== bProj ? aProj - bProj : a.linkId.localeCompare(b.linkId);
        });

        const firstLink = await tx
          .select({ teamId: contentSubmissionLinks.teamId })
          .from(contentSubmissionLinks)
          .where(eq(contentSubmissionLinks.id, sortedItems[0].linkId))
          .limit(1);
        const teamId = firstLink.at(0)?.teamId ?? null;
        let team: { id: string; cohortId: number; projectId: number | null } | undefined;
        if (teamId !== null) {
          const teamRows = await tx
            .select({
              id: submissionTeams.id,
              cohortId: submissionTeams.cohortId,
              projectId: submissionTeams.projectId,
            })
            .from(submissionTeams)
            .where(eq(submissionTeams.id, teamId))
            .for('update')
            .limit(1);
          team = teamRows.at(0);
          if (!team) throw new DatabaseError('P0002');
        } else if (sortedItems.length !== 1) {
          throw new DatabaseError('22023');
        }

        const published: { id: number; kind: Submission['kind'] }[] = [];
        for (const candidate of sortedItems) {
          const linkRows = await tx
            .select()
            .from(contentSubmissionLinks)
            .where(eq(contentSubmissionLinks.id, candidate.linkId))
            .for('update')
            .limit(1);
          const link = linkRows.at(0);
          if (!link) throw new DatabaseError('P0002');
          const decision = await tx
            .select({ linkId: contentSubmissionDecisions.linkId })
            .from(contentSubmissionDecisions)
            .where(eq(contentSubmissionDecisions.linkId, link.id))
            .limit(1);
          if (
            link.teamId !== teamId ||
            link.kind !== candidate.kind ||
            link.submittedAt === null ||
            link.revokedAt !== null ||
            decision.length > 0
          ) {
            throw new DatabaseError('40001');
          }
          let target = link.projectId ?? link.reviewId ?? link.organizerId ?? null;
          if (link.kind === 'project' && team!.projectId !== link.projectId) throw new DatabaseError('40001');

          let live = null;
          let latest = null;
          if (target !== null) {
            if (link.kind === 'project') {
              await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, target)).for('update');
            } else if (link.kind === 'review') {
              await tx.select({ id: reviews.id }).from(reviews).where(eq(reviews.id, target)).for('update');
            } else {
              await tx.select({ id: organizers.id }).from(organizers).where(eq(organizers.id, target)).for('update');
            }
            const [pubRows, editRows] = await Promise.all([
              readPublishedContentInTx(tx, link.kind, target),
              readEditableContentInTx(tx, link.kind, target),
            ]);
            live = pubRows.at(0) ?? null;
            latest = editRows.at(0) ?? null;
          }
          if (
            (latest?.revisionId ?? null) !== candidate.expectedRevision ||
            (latest?.editNumber ?? null) !== candidate.expectedEdit ||
            (live?.revisionId ?? null) !== candidate.expectedLive
          ) {
            throw new DatabaseError('40001');
          }

          const payload: Record<string, unknown> = { ...candidate.input };
          if (link.kind === 'project' || link.kind === 'review') {
            const cRows = await tx
              .select({ ordinal: cohorts.ordinal })
              .from(cohorts)
              .where(eq(cohorts.id, team!.cohortId))
              .limit(1);
            if (!cRows.length) throw new DatabaseError('P0002');
            payload.cohort = cRows[0].ordinal;
          }
          if (link.kind === 'review') {
            if (team!.projectId === null) throw new DatabaseError('22023');
            payload.projectId = team!.projectId;
          }

          const saved = await writeContentRecordInTx(tx, {
            actor: job.actor,
            kind: link.kind,
            selectedId: target,
            expectedRevision: latest?.revisionId ?? null,
            expectedEdit: latest?.editNumber ?? null,
            operation: 'save',
            payload,
          });
          target = saved.id;
          await writeContentRecordInTx(tx, {
            actor: job.actor,
            kind: link.kind,
            selectedId: target,
            expectedRevision: saved.revisionId,
            expectedEdit: saved.editNumber,
            operation: 'publish',
            payload: publicAssets,
          });
          if (candidate.restoreDraft) {
            await writeContentRecordInTx(tx, {
              actor: job.actor,
              kind: link.kind,
              selectedId: target,
              expectedRevision: saved.revisionId,
              expectedEdit: saved.editNumber,
              operation: 'save',
              payload: candidate.restoreDraft,
            });
          }
          if (link.kind === 'project' && team!.projectId === null) {
            await tx.update(submissionTeams).set({ projectId: target }).where(eq(submissionTeams.id, team!.id));
            team!.projectId = target;
          }
          await tx
            .insert(contentSubmissionDecisions)
            .values({ linkId: link.id, actor: job.actor, approved: true, contentId: target });
          published.push({ id: target, kind: link.kind });
        }

        await tx
          .update(submissionPublicationJobs)
          .set({ state: 'published', claim: null, leaseUntil: null })
          .where(eq(submissionPublicationJobs.id, job.id));
        return published;
      }

      await tx.insert(submissionPublicationAssets).values({
        jobId: job.id,
        sourceId: options.sourceAsset!,
        publicId: options.publicAsset!,
      });
      await tx
        .update(submissionPublicationJobs)
        .set({ state: 'queued', claim: null, leaseUntil: null, attempts: 0 })
        .where(eq(submissionPublicationJobs.id, job.id));
      return null;
    }),
  );
}

export async function releaseSubmissionPublication(selectedJob: string, worker: string) {
  await withDbError(() =>
    cmsDb()
      .update(submissionPublicationJobs)
      .set({
        state: sql`case when ${submissionPublicationJobs.attempts} >= 3 then 'failed' else 'queued' end`,
        claim: null,
        leaseUntil: null,
      })
      .where(
        and(
          eq(submissionPublicationJobs.id, selectedJob),
          eq(submissionPublicationJobs.claim, worker),
          eq(submissionPublicationJobs.state, 'processing'),
          sql`${submissionPublicationJobs.leaseUntil} > clock_timestamp()`,
        ),
      ),
  );
}
