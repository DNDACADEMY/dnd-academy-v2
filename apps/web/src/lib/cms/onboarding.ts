import 'server-only';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import { cmsDb, DatabaseError, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { blindIndex, decryptIdentity, encryptIdentity } from './identity';
import {
  type EmailTemplateKind,
  type OnboardingAttendanceSession,
  type OnboardingEmailLogSummary,
  type OnboardingMemberItem,
  type OnboardingSettings,
  type OnboardingSource,
  type OnboardingStage,
  type OnboardingSummary,
  type OnboardingTrackSummary,
  OnboardingValidationError,
  type OnboardingWorkspace,
  type OtStatus,
  type SlackStatus,
} from './onboarding-contract';
import { defaultOnboardingSettings } from './onboarding-template';
import {
  admissionEvents,
  admissionOnboardingAttendanceRecords,
  admissionOnboardingAttendanceSessions,
  admissionOnboardingEmailLogs,
  admissionOnboardingMembers,
  admissionOnboardingSettings,
  applicationResults,
  applications,
  cohorts,
} from './schema';
import { slackBotConfigured } from './slack-bot';

function emptyTrackSummary(): OnboardingTrackSummary {
  return { confirmed: 0, waitlist: 0, withdrawn: 0 };
}

function trackBucket(position: OnboardingMemberItem['position']): keyof OnboardingSummary['byTrack'] {
  if (position === 'ANDROID' || position === 'IOS') return 'APP';
  return position;
}

function isEmailEligible(member: Pick<OnboardingMemberItem, 'stage' | 'entrySource'>): EmailTemplateKind | null {
  if (member.stage !== 'CONFIRMED') return null;
  if (member.entrySource === 'INITIAL_PASS') return 'INITIAL_PASS';
  if (member.entrySource === 'WAITLIST_PROMOTED') return 'WAITLIST_PROMOTED';
  return null;
}

export function summarizeOnboarding(members: OnboardingMemberItem[]): OnboardingSummary {
  const byTrack = {
    APP: emptyTrackSummary(),
    BACKEND: emptyTrackSummary(),
    FRONTEND: emptyTrackSummary(),
    DESIGNER: emptyTrackSummary(),
  };
  let confirmed = 0;
  let waitlist = 0;
  let withdrawn = 0;
  let slackPending = 0;
  let slackDeactivateNeeded = 0;
  let emailUnsent = 0;

  for (const member of members) {
    const bucket = byTrack[trackBucket(member.position)];
    if (member.stage === 'CONFIRMED') {
      confirmed += 1;
      bucket.confirmed += 1;
      if (member.slackStatus === 'PENDING') slackPending += 1;
    } else if (member.stage === 'WAITLIST') {
      waitlist += 1;
      bucket.waitlist += 1;
    } else {
      withdrawn += 1;
      bucket.withdrawn += 1;
    }
    if (member.slackStatus === 'DEACTIVATE_NEEDED') slackDeactivateNeeded += 1;

    const kind = isEmailEligible(member);
    if (kind === 'INITIAL_PASS' && member.initialPassEmail?.status !== 'SENT') emailUnsent += 1;
    if (kind === 'WAITLIST_PROMOTED' && member.waitlistPromotedEmail?.status !== 'SENT') emailUnsent += 1;
  }

  return { confirmed, waitlist, withdrawn, slackPending, slackDeactivateNeeded, emailUnsent, byTrack };
}

export function onboardingMailConfigured() {
  return Boolean(process.env.DND_GMAIL_USER?.trim() && process.env.DND_GMAIL_APP_PASSWORD?.trim());
}

export async function readOnboardingWorkspace(actor: string, cohortId: number): Promise<OnboardingWorkspace> {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdmin(db, actor, 'admissions');
    const cohortRows = await db
      .select({ id: cohorts.id, ordinal: cohorts.ordinal })
      .from(cohorts)
      .where(eq(cohorts.id, cohortId))
      .limit(1);
    const cohort = cohortRows.at(0);
    if (!cohort) throw new DatabaseError('P0002');

    const [settingsRows, memberRows, logRows, sessionRows, attendanceRows] = await Promise.all([
      db.select().from(admissionOnboardingSettings).where(eq(admissionOnboardingSettings.cohortId, cohortId)).limit(1),
      db
        .select()
        .from(admissionOnboardingMembers)
        .where(eq(admissionOnboardingMembers.cohortId, cohortId))
        .orderBy(asc(admissionOnboardingMembers.waitlistRank), asc(admissionOnboardingMembers.id)),
      db
        .select()
        .from(admissionOnboardingEmailLogs)
        .where(eq(admissionOnboardingEmailLogs.cohortId, cohortId))
        .orderBy(desc(admissionOnboardingEmailLogs.sentAt), desc(admissionOnboardingEmailLogs.id)),
      db
        .select()
        .from(admissionOnboardingAttendanceSessions)
        .where(eq(admissionOnboardingAttendanceSessions.cohortId, cohortId))
        .orderBy(asc(admissionOnboardingAttendanceSessions.sessionDate), asc(admissionOnboardingAttendanceSessions.id)),
      db
        .select({
          sessionId: admissionOnboardingAttendanceRecords.sessionId,
          memberId: admissionOnboardingAttendanceRecords.memberId,
          checkedInAt: admissionOnboardingAttendanceRecords.checkedInAt,
        })
        .from(admissionOnboardingAttendanceRecords)
        .innerJoin(
          admissionOnboardingAttendanceSessions,
          eq(admissionOnboardingAttendanceRecords.sessionId, admissionOnboardingAttendanceSessions.id),
        )
        .where(eq(admissionOnboardingAttendanceSessions.cohortId, cohortId)),
    ]);

    const checkedInBySession = new Map<number, Record<number, string>>();
    for (const record of attendanceRows) {
      const bucket = checkedInBySession.get(record.sessionId) ?? {};
      bucket[record.memberId] = record.checkedInAt;
      checkedInBySession.set(record.sessionId, bucket);
    }

    const attendanceSessions: OnboardingAttendanceSession[] = sessionRows.map((row) => ({
      id: row.id,
      cohortId: row.cohortId,
      sessionDate: row.sessionDate,
      title: row.title,
      checkedIn: checkedInBySession.get(row.id) ?? {},
    }));

    const latestLogs = new Map<string, OnboardingEmailLogSummary>();
    for (const log of logRows) {
      const key = `${log.memberId}:${log.templateKind}`;
      const existing = latestLogs.get(key);
      if (!existing || (existing.status !== 'SENT' && log.status === 'SENT')) {
        latestLogs.set(key, {
          status: log.status as 'SENT' | 'FAILED',
          sentAt: log.sentAt,
          errorMessage: log.errorMessage ?? null,
        });
      }
    }

    const members: OnboardingMemberItem[] = memberRows.map((row) => ({
      id: row.id,
      cohortId: row.cohortId,
      applicationId: row.applicationId ?? null,
      position: row.position,
      name: decryptIdentity('name', row.nameCiphertext),
      email: decryptIdentity('email', row.emailCiphertext),
      stage: row.stage as OnboardingStage,
      entrySource: row.entrySource as OnboardingSource,
      waitlistRank: row.waitlistRank ?? null,
      slackStatus: row.slackStatus as SlackStatus,
      slackUserId: row.slackUserId ?? null,
      slackManualOverride: row.slackManualOverride,
      otStatus: row.otStatus as OtStatus,
      memo: row.memo,
      initialPassEmail: latestLogs.get(`${row.id}:INITIAL_PASS`) ?? null,
      waitlistNoticeEmail: latestLogs.get(`${row.id}:WAITLIST_NOTICE`) ?? null,
      waitlistPromotedEmail: latestLogs.get(`${row.id}:WAITLIST_PROMOTED`) ?? null,
    }));

    const stored = settingsRows.at(0);
    const defaults = defaultOnboardingSettings(cohortId);
    const settings: OnboardingSettings = stored
      ? {
          cohortId,
          slackInviteUrl: stored.slackInviteUrl,
          initialPassSubject: stored.initialPassSubject || defaults.initialPassSubject,
          initialPassBody: stored.initialPassBody || defaults.initialPassBody,
          waitlistNoticeSubject: stored.waitlistNoticeSubject || defaults.waitlistNoticeSubject,
          waitlistNoticeBody: stored.waitlistNoticeBody || defaults.waitlistNoticeBody,
          waitlistPromotedSubject: stored.waitlistPromotedSubject || defaults.waitlistPromotedSubject,
          waitlistPromotedBody: stored.waitlistPromotedBody || defaults.waitlistPromotedBody,
          updatedAt: stored.updatedAt,
        }
      : defaults;

    return {
      cohort,
      settings,
      members,
      attendanceSessions,
      summary: summarizeOnboarding(members),
      mailConfigured: onboardingMailConfigured(),
      slackConfigured: slackBotConfigured(),
    };
  });
}

export async function syncOnboardingFromEvent(
  actor: string,
  cohortId: number,
  eventId: number,
): Promise<{ imported: number; skipped: number }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const eventRows = await tx
        .select({ id: admissionEvents.id, cohortId: admissionEvents.cohortId })
        .from(admissionEvents)
        .where(and(eq(admissionEvents.id, eventId), eq(admissionEvents.cohortId, cohortId)))
        .limit(1);
      if (!eventRows.length) throw new DatabaseError('P0002');

      const candidates = await tx
        .select({
          applicationId: applications.id,
          position: applications.position,
          nameCiphertext: applications.nameCiphertext,
          emailCiphertext: applications.emailCiphertext,
          nameHmac: applications.nameHmac,
          emailHmac: applications.emailHmac,
          status: applicationResults.status,
          waitlistRank: applicationResults.waitlistRank,
        })
        .from(applicationResults)
        .innerJoin(applications, eq(applications.id, applicationResults.applicationId))
        .where(
          and(
            eq(applicationResults.eventId, eventId),
            eq(applicationResults.cohortId, cohortId),
            inArray(applicationResults.status, ['PASSED', 'WAITLISTED']),
          ),
        );

      const existing = await tx
        .select({
          applicationId: admissionOnboardingMembers.applicationId,
          nameHmac: admissionOnboardingMembers.nameHmac,
          emailHmac: admissionOnboardingMembers.emailHmac,
        })
        .from(admissionOnboardingMembers)
        .where(eq(admissionOnboardingMembers.cohortId, cohortId));

      const existingAppIds = new Set(
        existing.map((row) => row.applicationId).filter((id): id is number => id !== null),
      );
      const existingIdentities = new Set(existing.map((row) => row.nameHmac + row.emailHmac));

      const toInsert = candidates
        .filter(
          (row) => !existingAppIds.has(row.applicationId) && !existingIdentities.has(row.nameHmac + row.emailHmac),
        )
        .map((row) => ({
          cohortId,
          applicationId: row.applicationId,
          position: row.position,
          nameCiphertext: row.nameCiphertext,
          emailCiphertext: row.emailCiphertext,
          nameHmac: row.nameHmac,
          emailHmac: row.emailHmac,
          stage: row.status === 'PASSED' ? 'CONFIRMED' : 'WAITLIST',
          entrySource: row.status === 'PASSED' ? 'INITIAL_PASS' : 'WAITLIST',
          waitlistRank: row.status === 'WAITLISTED' ? (row.waitlistRank ?? null) : null,
        }));

      if (!toInsert.length) {
        return { imported: 0, skipped: candidates.length };
      }

      const inserted = await tx
        .insert(admissionOnboardingMembers)
        .values(toInsert)
        .onConflictDoNothing()
        .returning({ id: admissionOnboardingMembers.id });

      await recordAudit(tx, actor, 'onboarding.sync', `${cohortId}:${eventId}:${inserted.length}`);
      return { imported: inserted.length, skipped: candidates.length - inserted.length };
    }),
  );
}

export async function saveOnboardingSettings(
  actor: string,
  input: {
    cohortId: number;
    slackInviteUrl: string;
    initialPassSubject: string;
    initialPassBody: string;
    waitlistNoticeSubject: string;
    waitlistNoticeBody: string;
    waitlistPromotedSubject: string;
    waitlistPromotedBody: string;
  },
) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const now = new Date().toISOString();
      await tx
        .insert(admissionOnboardingSettings)
        .values({ ...input, updatedAt: now })
        .onConflictDoUpdate({
          target: admissionOnboardingSettings.cohortId,
          set: {
            slackInviteUrl: input.slackInviteUrl,
            initialPassSubject: input.initialPassSubject,
            initialPassBody: input.initialPassBody,
            waitlistNoticeSubject: input.waitlistNoticeSubject,
            waitlistNoticeBody: input.waitlistNoticeBody,
            waitlistPromotedSubject: input.waitlistPromotedSubject,
            waitlistPromotedBody: input.waitlistPromotedBody,
            updatedAt: now,
          },
        });
      await recordAudit(tx, actor, 'onboarding.settings', String(input.cohortId));
      return { outcome: 'saved' as const };
    }),
  );
}

export async function addInternalOnboardingMember(
  actor: string,
  input: { cohortId: number; name: string; email: string; position: OnboardingMemberItem['position']; memo?: string },
) {
  const name = input.name.trim();
  const email = input.email.trim();
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const inserted = await tx
        .insert(admissionOnboardingMembers)
        .values({
          cohortId: input.cohortId,
          applicationId: null,
          position: input.position,
          nameCiphertext: encryptIdentity('name', name),
          emailCiphertext: encryptIdentity('email', email),
          nameHmac: blindIndex('name', name),
          emailHmac: blindIndex('email', email),
          stage: 'CONFIRMED',
          entrySource: 'INTERNAL',
          waitlistRank: null,
          memo: (input.memo ?? '').trim(),
        })
        .returning({ id: admissionOnboardingMembers.id });
      const id = inserted.at(0)?.id;
      if (id === undefined) throw new DatabaseError('P0002');
      await recordAudit(tx, actor, 'onboarding.add-internal', `${input.cohortId}/${id}`);
      return { outcome: 'saved' as const, id };
    }),
  );
}

export async function importInternalOnboardingMembers(
  actor: string,
  cohortId: number,
  rows: {
    name: string;
    email: string;
    position: OnboardingMemberItem['position'];
    otStatus?: OtStatus;
    memo?: string;
  }[],
): Promise<{ imported: number; updated: number; skipped: number }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const existing = await tx
        .select({
          id: admissionOnboardingMembers.id,
          nameHmac: admissionOnboardingMembers.nameHmac,
          emailHmac: admissionOnboardingMembers.emailHmac,
          entrySource: admissionOnboardingMembers.entrySource,
          otStatus: admissionOnboardingMembers.otStatus,
          memo: admissionOnboardingMembers.memo,
        })
        .from(admissionOnboardingMembers)
        .where(eq(admissionOnboardingMembers.cohortId, cohortId));

      const existingByKey = new Map(existing.map((row) => [row.nameHmac + row.emailHmac, row]));
      const seenKeys = new Set<string>();
      const now = new Date().toISOString();
      let imported = 0;
      let updated = 0;
      let skipped = 0;

      for (const raw of rows) {
        const name = raw.name.trim();
        const email = raw.email.trim();
        const nameHmac = blindIndex('name', name);
        const emailHmac = blindIndex('email', email);
        const identityKey = nameHmac + emailHmac;
        if (seenKeys.has(identityKey)) {
          skipped += 1;
          continue;
        }
        seenKeys.add(identityKey);

        const prior = existingByKey.get(identityKey);
        if (prior) {
          const nextOt = prior.otStatus === 'PENDING' && raw.otStatus ? raw.otStatus : prior.otStatus;
          const nextMemo = !prior.memo && raw.memo ? raw.memo.trim() : prior.memo;
          if (prior.entrySource !== 'INTERNAL' || nextOt !== prior.otStatus || nextMemo !== prior.memo) {
            await tx
              .update(admissionOnboardingMembers)
              .set({
                entrySource: 'INTERNAL',
                otStatus: nextOt,
                memo: nextMemo,
                updatedAt: now,
              })
              .where(eq(admissionOnboardingMembers.id, prior.id));
            updated += 1;
          } else {
            skipped += 1;
          }
          continue;
        }

        await tx.insert(admissionOnboardingMembers).values({
          cohortId,
          applicationId: null,
          position: raw.position,
          nameCiphertext: encryptIdentity('name', name),
          emailCiphertext: encryptIdentity('email', email),
          nameHmac,
          emailHmac,
          stage: 'CONFIRMED',
          entrySource: 'INTERNAL',
          waitlistRank: null,
          otStatus: raw.otStatus ?? 'PENDING',
          memo: (raw.memo ?? '').trim(),
        });
        imported += 1;
      }

      await recordAudit(tx, actor, 'onboarding.import-internals', `${cohortId}:${imported}/${updated}`);
      return { imported, updated, skipped };
    }),
  );
}

export async function updateInternalOnboardingMember(
  actor: string,
  input: {
    cohortId: number;
    memberId: number;
    name: string;
    email: string;
    position: OnboardingMemberItem['position'];
  },
) {
  const name = input.name.trim();
  const email = input.email.trim();
  const result = await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({ id: admissionOnboardingMembers.id, entrySource: admissionOnboardingMembers.entrySource })
        .from(admissionOnboardingMembers)
        .where(
          and(
            eq(admissionOnboardingMembers.id, input.memberId),
            eq(admissionOnboardingMembers.cohortId, input.cohortId),
          ),
        )
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');
      if (member.entrySource !== 'INTERNAL') {
        return { outcome: 'error' as const, error: '내부 지원자만 이름·이메일·직군을 수정할 수 있습니다.' };
      }
      await tx
        .update(admissionOnboardingMembers)
        .set({
          position: input.position,
          nameCiphertext: encryptIdentity('name', name),
          emailCiphertext: encryptIdentity('email', email),
          nameHmac: blindIndex('name', name),
          emailHmac: blindIndex('email', email),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(admissionOnboardingMembers.id, member.id));
      await recordAudit(tx, actor, 'onboarding.update-internal', `${input.cohortId}/${member.id}`);
      return { outcome: 'saved' as const, id: member.id };
    }),
  );
  if (result.outcome === 'error') throw new OnboardingValidationError(result.error);
  return result;
}

export async function deleteOnboardingMember(actor: string, cohortId: number, memberId: number) {
  const result = await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({ id: admissionOnboardingMembers.id, entrySource: admissionOnboardingMembers.entrySource })
        .from(admissionOnboardingMembers)
        .where(and(eq(admissionOnboardingMembers.id, memberId), eq(admissionOnboardingMembers.cohortId, cohortId)))
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');
      if (member.entrySource !== 'INTERNAL') {
        return { outcome: 'error' as const, error: '내부 지원자만 삭제할 수 있습니다.' };
      }
      const sentLogs = await tx
        .select({ id: admissionOnboardingEmailLogs.id })
        .from(admissionOnboardingEmailLogs)
        .where(
          and(eq(admissionOnboardingEmailLogs.memberId, memberId), eq(admissionOnboardingEmailLogs.status, 'SENT')),
        )
        .limit(1);
      if (sentLogs.length) {
        return { outcome: 'error' as const, error: '메일이 발송된 인원은 삭제할 수 없습니다.' };
      }
      await tx.delete(admissionOnboardingMembers).where(eq(admissionOnboardingMembers.id, memberId));
      await recordAudit(tx, actor, 'onboarding.delete', `${cohortId}/${memberId}`);
      return { outcome: 'saved' as const, id: memberId };
    }),
  );
  if (result.outcome === 'error') throw new OnboardingValidationError(result.error);
  return result;
}

export async function updateOnboardingMember(
  actor: string,
  input: {
    cohortId: number;
    memberId: number;
    otStatus?: OtStatus;
    memo?: string;
    slackStatus?: SlackStatus;
    slackManualOverride?: boolean;
    waitlistRank?: number | null;
  },
) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
      if (input.otStatus !== undefined) patch.otStatus = input.otStatus;
      if (input.memo !== undefined) patch.memo = input.memo;
      if (input.slackStatus !== undefined) patch.slackStatus = input.slackStatus;
      if (input.slackManualOverride !== undefined) patch.slackManualOverride = input.slackManualOverride;
      if (input.waitlistRank !== undefined) patch.waitlistRank = input.waitlistRank;

      const updated = await tx
        .update(admissionOnboardingMembers)
        .set(patch)
        .where(
          and(
            eq(admissionOnboardingMembers.id, input.memberId),
            eq(admissionOnboardingMembers.cohortId, input.cohortId),
          ),
        )
        .returning({ id: admissionOnboardingMembers.id });
      const id = updated.at(0)?.id;
      if (id === undefined) throw new DatabaseError('P0002');
      await recordAudit(tx, actor, 'onboarding.update', `${input.cohortId}/${id}`);
      return { outcome: 'saved' as const, id };
    }),
  );
}

export async function promoteOnboardingMember(actor: string, cohortId: number, memberId: number) {
  const result = await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          id: admissionOnboardingMembers.id,
          stage: admissionOnboardingMembers.stage,
          entrySource: admissionOnboardingMembers.entrySource,
        })
        .from(admissionOnboardingMembers)
        .where(and(eq(admissionOnboardingMembers.id, memberId), eq(admissionOnboardingMembers.cohortId, cohortId)))
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');
      if (member.stage !== 'WAITLIST') {
        return { outcome: 'error' as const, error: '예비 대기자만 추합 승격할 수 있습니다.' };
      }
      await tx
        .update(admissionOnboardingMembers)
        .set({ stage: 'CONFIRMED', entrySource: 'WAITLIST_PROMOTED', updatedAt: new Date().toISOString() })
        .where(eq(admissionOnboardingMembers.id, member.id))
        .returning({ id: admissionOnboardingMembers.id });
      await recordAudit(tx, actor, 'onboarding.promote', `${cohortId}/${member.id}`);
      return { outcome: 'saved' as const, id: member.id };
    }),
  );
  if (result.outcome === 'error') throw new OnboardingValidationError(result.error);
  return result;
}

export async function demoteOnboardingMember(actor: string, cohortId: number, memberId: number) {
  const result = await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          id: admissionOnboardingMembers.id,
          stage: admissionOnboardingMembers.stage,
          entrySource: admissionOnboardingMembers.entrySource,
        })
        .from(admissionOnboardingMembers)
        .where(and(eq(admissionOnboardingMembers.id, memberId), eq(admissionOnboardingMembers.cohortId, cohortId)))
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');
      if (member.stage !== 'CONFIRMED' || member.entrySource !== 'WAITLIST_PROMOTED') {
        return { outcome: 'error' as const, error: '추합 승격된 인원만 예비로 되돌릴 수 있습니다.' };
      }
      const sentLogs = await tx
        .select({ id: admissionOnboardingEmailLogs.id })
        .from(admissionOnboardingEmailLogs)
        .where(
          and(
            eq(admissionOnboardingEmailLogs.memberId, member.id),
            eq(admissionOnboardingEmailLogs.templateKind, 'WAITLIST_PROMOTED'),
            eq(admissionOnboardingEmailLogs.status, 'SENT'),
          ),
        )
        .limit(1);
      if (sentLogs.length) {
        return { outcome: 'error' as const, error: '추합 안내 메일이 이미 발송되어 예비로 되돌릴 수 없습니다.' };
      }
      await tx
        .update(admissionOnboardingMembers)
        .set({ stage: 'WAITLIST', entrySource: 'WAITLIST', updatedAt: new Date().toISOString() })
        .where(eq(admissionOnboardingMembers.id, member.id))
        .returning({ id: admissionOnboardingMembers.id });
      await recordAudit(tx, actor, 'onboarding.demote', `${cohortId}/${member.id}`);
      return { outcome: 'saved' as const, id: member.id };
    }),
  );
  if (result.outcome === 'error') throw new OnboardingValidationError(result.error);
  return result;
}

export async function withdrawOnboardingMember(actor: string, cohortId: number, memberId: number) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          id: admissionOnboardingMembers.id,
          stage: admissionOnboardingMembers.stage,
          slackStatus: admissionOnboardingMembers.slackStatus,
        })
        .from(admissionOnboardingMembers)
        .where(and(eq(admissionOnboardingMembers.id, memberId), eq(admissionOnboardingMembers.cohortId, cohortId)))
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');

      const nextSlackStatus = member.slackStatus === 'JOINED' ? 'DEACTIVATE_NEEDED' : member.slackStatus;
      await tx
        .update(admissionOnboardingMembers)
        .set({ stage: 'WITHDRAWN', slackStatus: nextSlackStatus, updatedAt: new Date().toISOString() })
        .where(eq(admissionOnboardingMembers.id, member.id))
        .returning({ id: admissionOnboardingMembers.id });
      await recordAudit(tx, actor, 'onboarding.withdraw', `${cohortId}/${member.id}`);
      return { outcome: 'saved' as const, id: member.id };
    }),
  );
}

export async function restoreOnboardingMember(actor: string, cohortId: number, memberId: number) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          id: admissionOnboardingMembers.id,
          entrySource: admissionOnboardingMembers.entrySource,
          slackStatus: admissionOnboardingMembers.slackStatus,
        })
        .from(admissionOnboardingMembers)
        .where(and(eq(admissionOnboardingMembers.id, memberId), eq(admissionOnboardingMembers.cohortId, cohortId)))
        .limit(1);
      const member = rows.at(0);
      if (!member) throw new DatabaseError('P0002');

      const nextStage = member.entrySource === 'WAITLIST' ? 'WAITLIST' : 'CONFIRMED';
      const nextSlackStatus = member.slackStatus === 'DEACTIVATE_NEEDED' ? 'JOINED' : member.slackStatus;
      await tx
        .update(admissionOnboardingMembers)
        .set({ stage: nextStage, slackStatus: nextSlackStatus, updatedAt: new Date().toISOString() })
        .where(eq(admissionOnboardingMembers.id, member.id))
        .returning({ id: admissionOnboardingMembers.id });
      await recordAudit(tx, actor, 'onboarding.restore', `${cohortId}/${member.id}`);
      return { outcome: 'saved' as const, id: member.id };
    }),
  );
}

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
