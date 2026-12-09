import 'server-only';
import { and, eq, sql } from 'drizzle-orm';

import { cmsDb, type CmsExecutor, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import type {
  CohortRecruitmentRequest,
  PublicRecruitment,
  RecruitmentControls,
  RecruitmentInput,
} from './recruitment-contract';
import { admissionEvents, cohorts, recruitmentControls } from './schema';
import { DatabaseError } from './supabase';

async function loadRecruitmentSettingsFor(
  executor: CmsExecutor,
  targetCohort: number,
): Promise<RecruitmentControls | null> {
  const rows = await executor
    .select({
      version: recruitmentControls.version,
      cohortId: cohorts.id,
      cohort: cohorts.ordinal,
      applicationMode: recruitmentControls.applicationMode,
      startsAt: recruitmentControls.startsAt,
      endsAt: recruitmentControls.endsAt,
      developerUrl: recruitmentControls.developerUrl,
      designerUrl: recruitmentControls.designerUrl,
      notificationUrl: recruitmentControls.notificationUrl,
      passboardMode: recruitmentControls.passboardMode,
      eventId: admissionEvents.id,
      eventStartsAt: admissionEvents.startsAt,
      eventEndsAt: admissionEvents.endsAt,
      eventReady: admissionEvents.ready,
    })
    .from(recruitmentControls)
    .innerJoin(cohorts, eq(cohorts.id, recruitmentControls.cohortId))
    .leftJoin(admissionEvents, and(eq(admissionEvents.cohortId, cohorts.id), eq(admissionEvents.isCurrent, true)))
    .where(eq(recruitmentControls.cohortId, targetCohort))
    .limit(1);
  const row = rows.at(0);
  if (!row) return null;
  return {
    version: row.version,
    cohortId: row.cohortId,
    cohort: row.cohort,
    applicationMode: row.applicationMode as RecruitmentControls['applicationMode'],
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    developerUrl: row.developerUrl,
    designerUrl: row.designerUrl,
    notificationUrl: row.notificationUrl,
    passboardMode: row.passboardMode as RecruitmentControls['passboardMode'],
    announcement:
      row.eventId !== null && row.eventStartsAt !== null && row.eventReady !== null
        ? { startsAt: row.eventStartsAt, endsAt: row.eventEndsAt, ready: row.eventReady }
        : null,
  };
}

export async function readRecruitmentControls(): Promise<RecruitmentControls | null> {
  return withDbError(async () => {
    const active = await cmsDb()
      .select({ cohortId: recruitmentControls.cohortId })
      .from(recruitmentControls)
      .where(eq(recruitmentControls.singleton, true))
      .limit(1);
    const cohortId = active.at(0)?.cohortId;
    return cohortId === undefined ? null : loadRecruitmentSettingsFor(cmsDb(), cohortId);
  });
}

async function saveCohortRecruitmentInTx(
  tx: CmsExecutor,
  actor: string,
  expectedVersion: number | null,
  input: RecruitmentInput,
): Promise<RecruitmentControls> {
  const current = await tx
    .select({ version: recruitmentControls.version })
    .from(recruitmentControls)
    .where(eq(recruitmentControls.cohortId, input.cohortId))
    .limit(1);
  if ((current.at(0)?.version ?? null) !== expectedVersion) throw new DatabaseError('40001');

  await tx
    .insert(recruitmentControls)
    .values({
      cohortId: input.cohortId,
      applicationMode: input.applicationMode,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      developerUrl: input.developerUrl,
      designerUrl: input.designerUrl,
      notificationUrl: input.notificationUrl,
      passboardMode: input.passboardMode,
    })
    .onConflictDoUpdate({
      target: recruitmentControls.cohortId,
      set: {
        version: sql`${recruitmentControls.version} + 1`,
        applicationMode: input.applicationMode,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        developerUrl: input.developerUrl,
        designerUrl: input.designerUrl,
        notificationUrl: input.notificationUrl,
        passboardMode: input.passboardMode,
      },
    });
  await recordAudit(tx, actor, 'recruitment.controls', `cohort/${input.cohortId}`);
  const saved = await loadRecruitmentSettingsFor(tx, input.cohortId);
  if (!saved) throw new DatabaseError('P0002');
  return saved;
}

export function writeRecruitmentControls(actor: string, version: number | null, input: RecruitmentInput) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      await tx.execute(sql`select pg_catalog.pg_advisory_xact_lock(925041, 16)`);
      const active = await tx
        .select({ cohortId: recruitmentControls.cohortId })
        .from(recruitmentControls)
        .where(and(eq(recruitmentControls.singleton, true), eq(recruitmentControls.cohortId, input.cohortId)))
        .limit(1);
      if (!active.length) throw new DatabaseError('40001');
      return saveCohortRecruitmentInTx(tx, actor, version, input);
    }),
  );
}

export async function readPublicRecruitment(): Promise<PublicRecruitment | null> {
  const controls = process.env.DND_DATABASE_URL ? await readRecruitmentControls() : null;
  if (!controls) return null;
  const { version: _version, cohortId: _cohortId, ...settings } = controls;
  if (!['auto', 'open'].includes(settings.applicationMode)) {
    settings.developerUrl = null;
    settings.designerUrl = null;
  }
  return settings;
}

export function readCohortRecruitment(cohortId: number) {
  return withDbError(() => loadRecruitmentSettingsFor(cmsDb(), cohortId));
}

export function writeCohortRecruitment(actor: string, request: CohortRecruitmentRequest) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      await tx.execute(sql`select pg_catalog.pg_advisory_xact_lock(925041, 16)`);
      if (request.action === 'save') {
        return saveCohortRecruitmentInTx(tx, actor, request.version, request.input);
      }

      const [activeRows, targetRows] = await Promise.all([
        tx
          .select({ cohortId: recruitmentControls.cohortId })
          .from(recruitmentControls)
          .where(eq(recruitmentControls.singleton, true))
          .limit(1),
        tx
          .select({ version: recruitmentControls.version })
          .from(recruitmentControls)
          .where(eq(recruitmentControls.cohortId, request.cohortId))
          .limit(1),
      ]);
      const activeCohort = activeRows.at(0)?.cohortId ?? null;
      const nextVersion = targetRows.at(0)?.version ?? null;
      if (nextVersion === null || nextVersion !== request.version || activeCohort !== request.activeCohortId) {
        throw new DatabaseError('40001');
      }
      if (activeCohort !== request.cohortId) {
        await tx
          .update(recruitmentControls)
          .set({ singleton: false, version: sql`${recruitmentControls.version} + 1` })
          .where(eq(recruitmentControls.singleton, true));
        await tx
          .update(recruitmentControls)
          .set({ singleton: true, version: sql`${recruitmentControls.version} + 1` })
          .where(eq(recruitmentControls.cohortId, request.cohortId));
        await recordAudit(tx, actor, 'recruitment.activate', `cohort/${request.cohortId}`);
      }
      const saved = await loadRecruitmentSettingsFor(tx, request.cohortId);
      if (!saved) throw new DatabaseError('P0002');
      return saved;
    }),
  );
}
