import 'server-only';
import { asc, desc, eq } from 'drizzle-orm';

import { cmsDb, DatabaseError, withDbError } from './db';
import { requireAdminRead } from './db-helpers';
import { decryptIdentity } from './identity';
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
  type OnboardingWorkspace,
  type OtStatus,
  type SlackStatus,
} from './onboarding-contract';
import { resolveOnboardingSettings } from './onboarding-template';
import {
  admissionOnboardingAttendanceRecords,
  admissionOnboardingAttendanceSessions,
  admissionOnboardingEmailLogs,
  admissionOnboardingMembers,
  admissionOnboardingSettings,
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
    const [, cohortRows] = await Promise.all([
      requireAdminRead(db, actor, 'admissions'),
      db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).where(eq(cohorts.id, cohortId)).limit(1),
    ]);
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

    const settings: OnboardingSettings = resolveOnboardingSettings(cohortId, settingsRows.at(0));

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
