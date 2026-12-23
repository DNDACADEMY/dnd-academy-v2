import 'server-only';
import { eq } from 'drizzle-orm';

import { cmsDb, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { decryptIdentity } from './identity';
import { OnboardingValidationError, type SlackStatus } from './onboarding-contract';
import { admissionOnboardingMembers } from './schema';
import {
  listSlackChannelMemberIds,
  listSlackMeetingMembers,
  listSlackWorkspaceUsers,
  postSlackDirectMessage,
  SlackBotError,
  type SlackWorkspaceUser,
} from './slack-bot';
import { escapeSlackNoticeMrkdwn } from './slack-notice-contract';

export type SlackSyncSummary = {
  checked: number;
  joined: number;
  deactivateNeeded: number;
  deactivated: number;
  pending: number;
  skippedManual: number;
};

export async function syncOnboardingSlack(actor: string, cohortId: number): Promise<SlackSyncSummary> {
  let users: SlackWorkspaceUser[];
  try {
    users = await listSlackWorkspaceUsers();
  } catch (error) {
    if (error instanceof SlackBotError && error.code === 'missing_scope') {
      throw new OnboardingValidationError(
        'Slack 봇에 users:read.email 권한이 없습니다. Slack App 설정에서 권한을 추가하고 재설치해 주세요.',
      );
    }
    throw error;
  }

  const activeUsers = users.filter((user) => !user.deleted);
  const hasAnyEmail = users.some((user) => Boolean(user.email));
  if (activeUsers.length > 0 && !hasAnyEmail) {
    throw new OnboardingValidationError(
      'Slack 사용자 이메일을 읽지 못했습니다. Slack App에 users:read.email 권한이 있는지 확인해 주세요.',
    );
  }

  const byEmail = new Map<string, SlackWorkspaceUser>();
  for (const user of users) {
    if (!user.email) continue;
    const existing = byEmail.get(user.email);
    if (!existing || (existing.deleted && !user.deleted)) {
      byEmail.set(user.email, user);
    }
  }

  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const members = await tx
        .select({
          id: admissionOnboardingMembers.id,
          stage: admissionOnboardingMembers.stage,
          emailCiphertext: admissionOnboardingMembers.emailCiphertext,
          slackStatus: admissionOnboardingMembers.slackStatus,
          slackUserId: admissionOnboardingMembers.slackUserId,
          slackManualOverride: admissionOnboardingMembers.slackManualOverride,
        })
        .from(admissionOnboardingMembers)
        .where(eq(admissionOnboardingMembers.cohortId, cohortId));

      const summary: SlackSyncSummary = {
        checked: 0,
        joined: 0,
        deactivateNeeded: 0,
        deactivated: 0,
        pending: 0,
        skippedManual: 0,
      };
      const now = new Date().toISOString();

      for (const member of members) {
        if (member.slackManualOverride) {
          summary.skippedManual += 1;
          continue;
        }
        summary.checked += 1;
        const email = decryptIdentity('email', member.emailCiphertext).trim().toLowerCase();
        const match = byEmail.get(email);

        let nextStatus: SlackStatus = member.slackStatus as SlackStatus;
        let nextSlackUserId = member.slackUserId;

        if (match) {
          nextSlackUserId = match.id;
          if (!match.deleted) {
            nextStatus = member.stage === 'WITHDRAWN' ? 'DEACTIVATE_NEEDED' : 'JOINED';
          } else {
            nextStatus = member.stage === 'WITHDRAWN' ? 'DEACTIVATED' : 'PENDING';
          }
        } else if (member.stage !== 'WITHDRAWN' || member.slackStatus !== 'DEACTIVATE_NEEDED') {
          nextStatus = 'PENDING';
        }

        if (nextStatus === 'JOINED') summary.joined += 1;
        else if (nextStatus === 'DEACTIVATE_NEEDED') summary.deactivateNeeded += 1;
        else if (nextStatus === 'DEACTIVATED') summary.deactivated += 1;
        else summary.pending += 1;

        if (nextStatus !== member.slackStatus || nextSlackUserId !== member.slackUserId) {
          await tx
            .update(admissionOnboardingMembers)
            .set({ slackStatus: nextStatus, slackUserId: nextSlackUserId, updatedAt: now })
            .where(eq(admissionOnboardingMembers.id, member.id));
        }
      }

      await recordAudit(tx, actor, 'onboarding.sync-slack', `${cohortId}:${summary.checked}`);
      return summary;
    }),
  );
}

export type SlackDmDeliveryResult = {
  name: string;
  userId: string | null;
  displayName: string | null;
  dmChannel: string | null;
  ts: string | null;
  ok: boolean;
  error?: string;
};

export type SlackDmSummary = {
  sent: number;
  failed: number;
  results: SlackDmDeliveryResult[];
};

export async function sendOnboardingSlackDm(
  actor: string,
  input: { cohortId: number; channelId: string; names: string[]; template: string },
): Promise<SlackDmSummary> {
  await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
    }),
  );

  const [channelMemberIds, members] = await Promise.all([
    listSlackChannelMemberIds(input.channelId),
    listSlackMeetingMembers(),
  ]);
  const inChannel = new Set(channelMemberIds);
  const channelMembers = members.filter((member) => inChannel.has(member.id));

  const results: SlackDmDeliveryResult[] = [];
  let sent = 0;
  let failed = 0;

  for (const name of input.names) {
    const matches = channelMembers.filter(
      (member) =>
        member.name.trim() === name ||
        member.realName.trim() === name ||
        member.name.trim().endsWith(` ${name}`) ||
        member.name.trim().endsWith(`]${name}`),
    );
    if (matches.length !== 1) {
      failed += 1;
      results.push({
        name,
        userId: null,
        displayName: null,
        dmChannel: null,
        ts: null,
        ok: false,
        error: matches.length === 0 ? '채널에서 멤버를 찾을 수 없습니다.' : '채널 내 동명이인이 여러 명입니다.',
      });
      continue;
    }

    const target = matches[0];
    const text = escapeSlackNoticeMrkdwn(input.template.replaceAll('{{이름}}', name));
    try {
      const delivered = await postSlackDirectMessage(target.id, text);
      sent += 1;
      results.push({
        name,
        userId: target.id,
        displayName: target.name,
        dmChannel: delivered.channel,
        ts: delivered.ts,
        ok: true,
      });
    } catch (error) {
      failed += 1;
      results.push({
        name,
        userId: target.id,
        displayName: target.name,
        dmChannel: null,
        ts: null,
        ok: false,
        error: error instanceof SlackBotError ? error.code : 'unexpected_error',
      });
    }
  }

  await withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      await recordAudit(tx, actor, 'onboarding.send-slack-dm', `${input.cohortId}:${sent}/${input.names.length}`);
    }),
  );

  return { sent, failed, results };
}
