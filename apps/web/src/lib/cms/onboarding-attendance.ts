import 'server-only';
import { and, eq } from 'drizzle-orm';

import { cmsDb, DatabaseError, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import {
  admissionOnboardingAttendanceRecords,
  admissionOnboardingAttendanceSessions,
  admissionOnboardingMembers,
  cohorts,
} from './schema';

export async function createOnboardingAttendanceSession(
  actor: string,
  input: { cohortId: number; sessionDate: string; title: string },
) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const cohortRows = await tx
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(eq(cohorts.id, input.cohortId))
        .limit(1);
      if (!cohortRows.length) throw new DatabaseError('P0002');

      const inserted = await tx
        .insert(admissionOnboardingAttendanceSessions)
        .values({
          cohortId: input.cohortId,
          sessionDate: input.sessionDate,
          title: input.title.trim(),
        })
        .returning({ id: admissionOnboardingAttendanceSessions.id });
      const id = inserted.at(0)?.id;
      if (id === undefined) throw new DatabaseError('P0002');
      await recordAudit(tx, actor, 'onboarding.attendance.session.create', `${input.cohortId}/${id}`);
      return { outcome: 'saved' as const, id };
    }),
  );
}

export async function deleteOnboardingAttendanceSession(actor: string, cohortId: number, sessionId: number) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const deleted = await tx
        .delete(admissionOnboardingAttendanceSessions)
        .where(
          and(
            eq(admissionOnboardingAttendanceSessions.id, sessionId),
            eq(admissionOnboardingAttendanceSessions.cohortId, cohortId),
          ),
        )
        .returning({ id: admissionOnboardingAttendanceSessions.id });
      if (!deleted.length) throw new DatabaseError('P0002');
      await recordAudit(tx, actor, 'onboarding.attendance.session.delete', `${cohortId}/${sessionId}`);
      return { outcome: 'saved' as const, id: sessionId };
    }),
  );
}

export async function toggleOnboardingAttendance(
  actor: string,
  input: { cohortId: number; sessionId: number; memberId: number; attended: boolean },
) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const [sessionRows, memberRows] = await Promise.all([
        tx
          .select({ id: admissionOnboardingAttendanceSessions.id })
          .from(admissionOnboardingAttendanceSessions)
          .where(
            and(
              eq(admissionOnboardingAttendanceSessions.id, input.sessionId),
              eq(admissionOnboardingAttendanceSessions.cohortId, input.cohortId),
            ),
          )
          .limit(1),
        tx
          .select({ id: admissionOnboardingMembers.id })
          .from(admissionOnboardingMembers)
          .where(
            and(
              eq(admissionOnboardingMembers.id, input.memberId),
              eq(admissionOnboardingMembers.cohortId, input.cohortId),
            ),
          )
          .limit(1),
      ]);
      if (!sessionRows.length || !memberRows.length) throw new DatabaseError('P0002');

      const now = new Date().toISOString();
      if (input.attended) {
        await tx
          .insert(admissionOnboardingAttendanceRecords)
          .values({
            sessionId: input.sessionId,
            memberId: input.memberId,
            checkedInAt: now,
            checkedBy: actor,
          })
          .onConflictDoNothing();
      } else {
        await tx
          .delete(admissionOnboardingAttendanceRecords)
          .where(
            and(
              eq(admissionOnboardingAttendanceRecords.sessionId, input.sessionId),
              eq(admissionOnboardingAttendanceRecords.memberId, input.memberId),
            ),
          );
      }
      await recordAudit(
        tx,
        actor,
        'onboarding.attendance.toggle',
        `${input.cohortId}/${input.sessionId}/${input.memberId}:${input.attended ? 'in' : 'out'}`,
      );
      return { outcome: 'saved' as const, attended: input.attended, checkedInAt: input.attended ? now : null };
    }),
  );
}
