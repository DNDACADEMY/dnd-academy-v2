import 'server-only';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  admissionsRequest,
  MissingApplicantsError,
  type AdmissionsApplicantList,
  type AdmissionsEventSelection,
  type AdmissionsSelection,
  type AdmissionsState,
  type AdmissionsWriteResult,
} from './admissions-contract';
import { cmsDb, withDbError } from './db';
import { DatabaseError } from './db';
import { recordAudit, requireAdmin, requireAdminRead } from './db-helpers';
import { blindIndex, decryptIdentity, encryptIdentity } from './identity';
import { admissionEvents, applicationResults, applications, cohorts } from './schema';

function hashes({ name, email }: { name: string; email: string }) {
  return { nameHash: blindIndex('name', name), emailHash: blindIndex('email', email) };
}

const eventSelection = {
  id: admissionEvents.id,
  cohort_id: admissionEvents.cohortId,
  name: admissionEvents.name,
  starts_at: admissionEvents.startsAt,
  ends_at: admissionEvents.endsAt,
  ready: admissionEvents.ready,
  is_current: admissionEvents.isCurrent,
};

export async function readAdmissions(
  actor: string,
  eventId?: number,
  identity?: { name: string; email: string },
): Promise<AdmissionsState> {
  const indexed = identity && hashes(identity);
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'admissions');
    const [cohortRows, eventRows, matchRows] = await Promise.all([
      db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).orderBy(desc(cohorts.ordinal)),
      db.select(eventSelection).from(admissionEvents).orderBy(desc(admissionEvents.id)),
      eventId !== undefined && indexed
        ? db
            .select({
              id: applications.id,
              position: applications.position,
              status: applicationResults.status,
            })
            .from(admissionEvents)
            .innerJoin(applications, eq(applications.cohortId, admissionEvents.cohortId))
            .leftJoin(
              applicationResults,
              and(
                eq(applicationResults.eventId, admissionEvents.id),
                eq(applicationResults.applicationId, applications.id),
              ),
            )
            .where(
              and(
                eq(admissionEvents.id, eventId),
                eq(applications.nameHmac, indexed.nameHash),
                eq(applications.emailHmac, indexed.emailHash),
              ),
            )
            .limit(1)
        : [],
    ]);
    return {
      cohorts: cohortRows,
      events: eventRows,
      match: (matchRows.at(0) as AdmissionsState['match']) ?? null,
    };
  });
}

export async function readCohortEvents(cohortId: number): Promise<AdmissionsState['events']> {
  return withDbError(() =>
    cmsDb()
      .select(eventSelection)
      .from(admissionEvents)
      .where(eq(admissionEvents.cohortId, cohortId))
      .orderBy(desc(admissionEvents.id)),
  );
}

export async function readAdmissionsSelection(
  actor: string,
  selection: AdmissionsSelection,
): Promise<AdmissionsState['cohorts'] | AdmissionsEventSelection | AdmissionsState['match'] | AdmissionsApplicantList> {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdminRead(db, actor, 'admissions');
    if (selection.scope === 'cohorts') {
      return db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).orderBy(desc(cohorts.ordinal));
    }
    if (selection.scope === 'event') {
      const [eventRows, currentRows] = await Promise.all([
        db.select(eventSelection).from(admissionEvents).where(eq(admissionEvents.id, selection.eventId)).limit(1),
        db.select({ id: admissionEvents.id }).from(admissionEvents).where(eq(admissionEvents.isCurrent, true)).limit(1),
      ]);
      const event = eventRows.at(0);
      if (!event) throw new DatabaseError('P0002');
      return { event, currentEventId: currentRows.at(0)?.id ?? null };
    }
    if (selection.scope === 'applicants') {
      const cohortRows = await db
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(eq(cohorts.id, selection.cohortId))
        .limit(1);
      if (!cohortRows.length) throw new DatabaseError('P0002');
      const applicantRows =
        selection.eventId !== undefined
          ? await db
              .select({
                id: applications.id,
                position: applications.position,
                nameCiphertext: applications.nameCiphertext,
                emailCiphertext: applications.emailCiphertext,
                status: applicationResults.status,
              })
              .from(applications)
              .leftJoin(
                applicationResults,
                and(
                  eq(applicationResults.eventId, selection.eventId),
                  eq(applicationResults.applicationId, applications.id),
                ),
              )
              .where(eq(applications.cohortId, selection.cohortId))
              .orderBy(desc(applications.id))
          : await db
              .select({
                id: applications.id,
                position: applications.position,
                nameCiphertext: applications.nameCiphertext,
                emailCiphertext: applications.emailCiphertext,
              })
              .from(applications)
              .where(eq(applications.cohortId, selection.cohortId))
              .orderBy(desc(applications.id));
      const counts: AdmissionsApplicantList['counts'] = {};
      const rows: AdmissionsApplicantList['rows'] = applicantRows.map((row) => {
        counts[row.position] = (counts[row.position] ?? 0) + 1;
        return {
          id: row.id,
          name: decryptIdentity('name', row.nameCiphertext),
          email: decryptIdentity('email', row.emailCiphertext),
          position: row.position,
          ...('status' in row
            ? { status: (row.status as AdmissionsApplicantList['rows'][number]['status']) ?? null }
            : {}),
        };
      });
      await recordAudit(db, actor, 'applicants-view', `${selection.cohortId}:${rows.length}`);
      return { total: rows.length, counts, rows };
    }
    const rows = await db
      .select({
        id: applications.id,
        position: applications.position,
        status: applicationResults.status,
      })
      .from(admissionEvents)
      .innerJoin(
        applications,
        and(eq(applications.id, selection.applicantId), eq(applications.cohortId, admissionEvents.cohortId)),
      )
      .leftJoin(
        applicationResults,
        and(eq(applicationResults.eventId, admissionEvents.id), eq(applicationResults.applicationId, applications.id)),
      )
      .where(eq(admissionEvents.id, selection.eventId))
      .limit(1);
    return (rows.at(0) as AdmissionsState['match']) ?? null;
  });
}

export async function writeAdmissions(
  actor: string,
  request: z.infer<typeof admissionsRequest>,
): Promise<AdmissionsState | AdmissionsWriteResult> {
  if (request.action === 'search') return readAdmissions(actor, request.eventId, request.identity);

  if (request.action === 'applicants') {
    const rows = request.rows.map((row) => ({
      name: row.name,
      email: row.email,
      position: row.position,
      ...hashes(row),
    }));
    if (new Set(rows.map((row) => row.nameHash + row.emailHash)).size !== rows.length) {
      return { outcome: 'conflict' };
    }
    return withDbError(() =>
      cmsDb().transaction(async (tx) => {
        await requireAdmin(tx, actor, 'admissions');
        const cohortRows = await tx
          .select({ id: cohorts.id })
          .from(cohorts)
          .where(eq(cohorts.id, request.cohortId))
          .for('update')
          .limit(1);
        const cohort = cohortRows.at(0);
        if (!cohort) throw new DatabaseError('P0002');

        const existingRows = await tx
          .select({
            nameHmac: applications.nameHmac,
            emailHmac: applications.emailHmac,
            position: applications.position,
          })
          .from(applications)
          .where(eq(applications.cohortId, cohort.id));
        const existingPosition = new Map(existingRows.map((row) => [row.nameHmac + row.emailHmac, row.position]));

        const toInsert: {
          cohortId: number;
          position: (typeof rows)[number]['position'];
          nameCiphertext: string;
          emailCiphertext: string;
          nameHmac: string;
          emailHmac: string;
        }[] = [];

        for (const item of rows) {
          const prior = existingPosition.get(item.nameHash + item.emailHash);
          if (prior !== undefined) {
            if (prior !== item.position) return { outcome: 'conflict' };
            continue;
          }
          toInsert.push({
            cohortId: cohort.id,
            position: item.position,
            nameCiphertext: encryptIdentity('name', item.name),
            emailCiphertext: encryptIdentity('email', item.email),
            nameHmac: item.nameHash,
            emailHmac: item.emailHash,
          });
        }

        if (!toInsert.length) return { outcome: 'saved', changed: 0 };

        const inserted = await tx
          .insert(applications)
          .values(toInsert)
          .onConflictDoNothing()
          .returning({ id: applications.id });
        if (inserted.length) {
          await recordAudit(tx, actor, 'applicants', `${cohort.id}:${inserted.length}`);
        }
        return { outcome: 'saved', changed: inserted.length };
      }),
    );
  }

  if (request.action === 'results') {
    const rows = request.rows.map((row, index) => ({
      row: index + 1,
      name: row.name,
      email: row.email,
      status: row.status,
      waitlistRank: row.status === 'WAITLISTED' ? (row.waitlistRank ?? null) : null,
      ...hashes(row),
    }));
    if (new Set(rows.map((row) => row.nameHash + row.emailHash)).size !== rows.length) {
      return { outcome: 'conflict' };
    }
    const result = await withDbError(() =>
      cmsDb().transaction(async (tx) => {
        await requireAdmin(tx, actor, 'admissions');
        const eventRows = await tx
          .select({ id: admissionEvents.id, cohortId: admissionEvents.cohortId })
          .from(admissionEvents)
          .where(eq(admissionEvents.id, request.eventId))
          .for('update')
          .limit(1);
        const event = eventRows.at(0);
        if (!event) throw new DatabaseError('P0002');

        const existingApplicants = await tx
          .select({
            id: applications.id,
            position: applications.position,
            nameHmac: applications.nameHmac,
            emailHmac: applications.emailHmac,
          })
          .from(applications)
          .where(eq(applications.cohortId, event.cohortId));
        const applicantByKey = new Map(
          existingApplicants.map((row) => [row.nameHmac + row.emailHmac, { id: row.id, position: row.position }]),
        );

        if (request.position) {
          for (const item of rows) {
            const existing = applicantByKey.get(item.nameHash + item.emailHash);
            if (existing && existing.position !== request.position) {
              return { outcome: 'conflict' as const };
            }
          }
          const toInsert = rows
            .filter((item) => !applicantByKey.has(item.nameHash + item.emailHash))
            .map((item) => ({
              cohortId: event.cohortId,
              position: request.position!,
              nameCiphertext: encryptIdentity('name', item.name),
              emailCiphertext: encryptIdentity('email', item.email),
              nameHmac: item.nameHash,
              emailHmac: item.emailHash,
            }));
          if (toInsert.length) {
            const inserted = await tx.insert(applications).values(toInsert).onConflictDoNothing().returning({
              id: applications.id,
              nameHmac: applications.nameHmac,
              emailHmac: applications.emailHmac,
            });
            for (const row of inserted) {
              applicantByKey.set(row.nameHmac + row.emailHmac, { id: row.id, position: request.position });
            }
            if (inserted.length) {
              await recordAudit(tx, actor, 'applicants', `${event.cohortId}:${inserted.length}`);
            }
          }
        } else {
          const missing = rows
            .filter((item) => !applicantByKey.has(item.nameHash + item.emailHash))
            .map(({ row, name, email }) => ({ row, name, email }));
          if (missing.length) return { outcome: 'missing' as const, missing };
        }

        let changed = 0;
        for (const item of rows) {
          const applicant = applicantByKey.get(item.nameHash + item.emailHash);
          if (!applicant) throw new DatabaseError('P0002');
          const applicantId = applicant.id;
          const upserted = await tx
            .insert(applicationResults)
            .values({
              eventId: event.id,
              applicationId: applicantId,
              cohortId: event.cohortId,
              status: item.status,
              waitlistRank: item.waitlistRank,
            })
            .onConflictDoUpdate({
              target: [applicationResults.eventId, applicationResults.applicationId],
              set: { status: item.status, waitlistRank: item.waitlistRank },
              setWhere: sql`${applicationResults.status} is distinct from ${item.status}::public.application_status or ${applicationResults.waitlistRank} is distinct from ${item.waitlistRank}`,
            })
            .returning({ applicationId: applicationResults.applicationId });
          if (upserted.length) {
            await recordAudit(tx, actor, 'result', `${event.id}/${applicantId}`);
            changed += 1;
          }
        }
        return { outcome: 'saved' as const, changed };
      }),
    );
    if (result.outcome === 'missing') throw new MissingApplicantsError(result.missing);
    return result;
  }

  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      if (request.action === 'cohort') {
        const inserted = await tx
          .insert(cohorts)
          .values({ ordinal: request.ordinal })
          .onConflictDoNothing({ target: cohorts.ordinal })
          .returning({ id: cohorts.id });
        const targetId = inserted.at(0)?.id;
        if (targetId === undefined) return { outcome: 'duplicate' };
        await recordAudit(tx, actor, 'cohort', String(targetId));
        return { outcome: 'saved', id: targetId };
      }

      if (request.action === 'applicant') {
        const cohortRows = await tx
          .select({ id: cohorts.id })
          .from(cohorts)
          .where(eq(cohorts.id, request.cohortId))
          .for('update')
          .limit(1);
        const cohort = cohortRows.at(0);
        if (!cohort) throw new DatabaseError('P0002');
        const { nameHash, emailHash } = hashes(request);
        const inserted = await tx
          .insert(applications)
          .values({
            cohortId: cohort.id,
            position: request.position,
            nameCiphertext: encryptIdentity('name', request.name),
            emailCiphertext: encryptIdentity('email', request.email),
            nameHmac: nameHash,
            emailHmac: emailHash,
          })
          .onConflictDoNothing()
          .returning({ id: applications.id });
        const targetId = inserted.at(0)?.id;
        if (targetId === undefined) {
          const existing = await tx
            .select({ position: applications.position })
            .from(applications)
            .where(
              and(
                eq(applications.cohortId, cohort.id),
                eq(applications.nameHmac, nameHash),
                eq(applications.emailHmac, emailHash),
              ),
            )
            .limit(1);
          return { outcome: existing.at(0)?.position === request.position ? 'duplicate' : 'conflict' };
        }
        await recordAudit(tx, actor, 'applicant', String(targetId));
        return { outcome: 'saved', id: targetId };
      }

      if (request.action === 'update-applicant') {
        const updated = await tx
          .update(applications)
          .set({ position: request.position })
          .where(and(eq(applications.id, request.applicantId), eq(applications.cohortId, request.cohortId)))
          .returning({ id: applications.id });
        const targetId = updated.at(0)?.id;
        if (targetId === undefined) throw new DatabaseError('P0002');
        await recordAudit(tx, actor, 'applicant.update', String(targetId));
        return { outcome: 'saved', id: targetId };
      }

      if (request.action === 'delete-applicant') {
        await tx
          .delete(applicationResults)
          .where(
            and(
              eq(applicationResults.applicationId, request.applicantId),
              eq(applicationResults.cohortId, request.cohortId),
            ),
          );
        const deleted = await tx
          .delete(applications)
          .where(and(eq(applications.id, request.applicantId), eq(applications.cohortId, request.cohortId)))
          .returning({ id: applications.id });
        const targetId = deleted.at(0)?.id;
        if (targetId === undefined) throw new DatabaseError('P0002');
        await recordAudit(tx, actor, 'applicant.delete', String(targetId));
        return { outcome: 'saved', id: targetId };
      }

      if (request.action === 'event') {
        await tx.execute(sql`select pg_advisory_xact_lock(160026)`);
        const cohortRows = await tx
          .select({ id: cohorts.id, ordinal: cohorts.ordinal })
          .from(cohorts)
          .where(eq(cohorts.id, request.cohortId))
          .limit(1);
        const cohort = cohortRows.at(0);
        if (!cohort) throw new DatabaseError('P0002');
        const existingEvent = await tx
          .select({ cohortId: admissionEvents.cohortId })
          .from(admissionEvents)
          .where(eq(admissionEvents.id, request.id))
          .for('update')
          .limit(1);
        if (existingEvent.length && existingEvent[0].cohortId !== cohort.id) throw new DatabaseError('23514');
        if (cohort.ordinal === 16 && Date.parse(request.startsAt) !== Date.parse('2026-12-19T00:00:00+09:00')) {
          throw new DatabaseError('23514');
        }
        if (request.current) {
          await tx
            .update(admissionEvents)
            .set({ isCurrent: false })
            .where(and(eq(admissionEvents.isCurrent, true), ne(admissionEvents.id, request.id)));
        }
        await tx
          .insert(admissionEvents)
          .values({
            id: request.id,
            cohortId: cohort.id,
            name: request.name,
            startsAt: request.startsAt,
            endsAt: request.endsAt,
            ready: false,
            isCurrent: request.current,
          })
          .onConflictDoUpdate({
            target: admissionEvents.id,
            set: {
              name: request.name,
              startsAt: request.startsAt,
              endsAt: request.endsAt,
              ready: false,
              isCurrent: request.current,
            },
          });
        await recordAudit(tx, actor, 'event', String(request.id));
        return { outcome: 'saved', id: request.id };
      }

      const updated = await tx
        .update(admissionEvents)
        .set({ ready: request.action === 'ready' })
        .where(eq(admissionEvents.id, request.eventId))
        .returning({ id: admissionEvents.id });
      const targetId = updated.at(0)?.id;
      if (targetId === undefined) throw new DatabaseError('P0002');
      await recordAudit(tx, actor, request.action, String(targetId));
      return { outcome: 'saved', id: targetId };
    }),
  );
}
