import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';

import { cmsDb, DatabaseError, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { blindIndex, encryptIdentity } from './identity';
import {
  type OnboardingMemberItem,
  OnboardingValidationError,
  type OtStatus,
  type SlackStatus,
} from './onboarding-contract';
import {
  admissionEvents,
  admissionOnboardingEmailLogs,
  admissionOnboardingMembers,
  admissionOnboardingSettings,
  applicationResults,
  applications,
} from './schema';

export { onboardingMailConfigured, readOnboardingWorkspace, summarizeOnboarding } from './onboarding-queries';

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
