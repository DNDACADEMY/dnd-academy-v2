import 'server-only';
import { randomBytes } from 'node:crypto';
import tls from 'node:tls';

import { and, eq, inArray } from 'drizzle-orm';

import type { positions } from './admissions-contract';
import { cmsDb, DatabaseError, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { decryptIdentity } from './identity';
import { defaultOnboardingSettings, onboardingMailConfigured } from './onboarding';
import { type EmailTemplateKind, OnboardingValidationError } from './onboarding-contract';
import {
  admissionOnboardingEmailLogs,
  admissionOnboardingMembers,
  admissionOnboardingSettings,
  cohorts,
} from './schema';

const positionKoreanLabels: Record<(typeof positions)[number], string> = {
  FRONTEND: '프론트엔드',
  BACKEND: '백엔드',
  ANDROID: '안드로이드',
  IOS: 'iOS',
  DESIGNER: '디자인',
};

export type OnboardingMailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type OnboardingMailSender = (message: OnboardingMailMessage) => Promise<{ messageId: string }>;

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function replaceVariables(template: string, vars: Record<string, string>) {
  return template.replace(/\{\{(이름|name|직군|position|기수|cohort|슬랙초대링크|slackInviteUrl)\}\}/g, (_, key) => {
    return vars[key] ?? '';
  });
}

export function renderOnboardingTemplate(
  template: string,
  vars: { name: string; position: string; cohort: string; slackInviteUrl: string },
) {
  const map: Record<string, string> = {
    이름: vars.name,
    name: vars.name,
    직군: vars.position,
    position: vars.position,
    기수: vars.cohort,
    cohort: vars.cohort,
    슬랙초대링크: vars.slackInviteUrl,
    slackInviteUrl: vars.slackInviteUrl,
  };
  const text = replaceVariables(template, map);
  const htmlEscaped = escapeHtml(text).replace(/\r?\n/g, '<br />');
  return {
    text,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif; line-height: 1.6; color: #111827;">${htmlEscaped}</div>`,
  };
}

function encodeMimeWord(value: string) {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function chunkBase64(value: string) {
  const b64 = Buffer.from(value, 'utf8').toString('base64');
  return b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function sanitizeHeaderValue(value: string) {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function buildMimeMessage(from: string, message: OnboardingMailMessage, messageId: string) {
  const boundary = `dnd-${randomBytes(12).toString('hex')}`;
  const headers = [
    `From: DND <${sanitizeHeaderValue(from)}>`,
    `To: <${sanitizeHeaderValue(message.to)}>`,
    `Subject: ${encodeMimeWord(sanitizeHeaderValue(message.subject))}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    chunkBase64(message.text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    chunkBase64(message.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
  const full = `${headers.join('\r\n')}\r\n\r\n${body}`;
  return full.replace(/^\./gm, '..');
}

async function sendViaGmailSmtp(message: OnboardingMailMessage): Promise<{ messageId: string }> {
  const user = process.env.DND_GMAIL_USER?.trim();
  const pass = process.env.DND_GMAIL_APP_PASSWORD?.trim();
  if (!user || !pass) {
    throw new OnboardingValidationError(
      'Gmail 발송 환경 변수(DND_GMAIL_USER, DND_GMAIL_APP_PASSWORD)가 설정되지 않았습니다.',
    );
  }
  const messageId = `<${randomBytes(12).toString('hex')}@dnd.ac>`;
  const mime = buildMimeMessage(user, message, messageId);

  await new Promise<void>((resolve, reject) => {
    const socket = tls.connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' });
    socket.setTimeout(15_000);
    let buffer = '';
    let waiting: ((line: string) => void) | null = null;
    let settled = false;

    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    }

    function readResponse(): Promise<string> {
      return new Promise((res, rej) => {
        const tryConsume = () => {
          const lines = buffer.split('\r\n');
          while (lines.length > 1) {
            const line = lines.shift()!;
            if (/^\d{3} /.test(line)) {
              buffer = lines.join('\r\n');
              res(line);
              return true;
            }
          }
          return false;
        };
        if (tryConsume()) return;
        waiting = () => {
          if (tryConsume()) waiting = null;
        };
        socket.once('error', rej);
      });
    }

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      waiting?.(buffer);
    });
    socket.on('timeout', () => finish(new Error('Gmail SMTP 연결 시간이 초과되었습니다.')));
    socket.on('error', (error) => finish(error));

    async function command(cmd: string, expectedPrefix: string) {
      socket.write(`${cmd}\r\n`);
      const response = await readResponse();
      if (!response.startsWith(expectedPrefix)) {
        throw new Error(`SMTP 오류: ${response}`);
      }
    }

    void (async () => {
      try {
        const greeting = await readResponse();
        if (!greeting.startsWith('220')) throw new Error(`SMTP 연결 오류: ${greeting}`);
        await command('EHLO dnd.ac', '250');
        await command('AUTH LOGIN', '334');
        await command(Buffer.from(user, 'utf8').toString('base64'), '334');
        await command(Buffer.from(pass, 'utf8').toString('base64'), '235');
        await command(`MAIL FROM:<${sanitizeHeaderValue(user)}>`, '250');
        await command(`RCPT TO:<${sanitizeHeaderValue(message.to)}>`, '250');
        await command('DATA', '354');
        socket.write(`${mime}\r\n.\r\n`);
        const accepted = await readResponse();
        if (!accepted.startsWith('250')) throw new Error(`SMTP 전송 실패: ${accepted}`);
        await command('QUIT', '221').catch(() => undefined);
        finish();
      } catch (error) {
        finish(error instanceof Error ? error : new Error('SMTP 전송 중 오류가 발생했습니다.'));
      }
    })();
  });

  return { messageId };
}

function selectTemplate(settings: ReturnType<typeof defaultOnboardingSettings>, templateKind: EmailTemplateKind) {
  const subject = templateKind === 'INITIAL_PASS' ? settings.initialPassSubject : settings.waitlistPromotedSubject;
  const body = templateKind === 'INITIAL_PASS' ? settings.initialPassBody : settings.waitlistPromotedBody;
  if (!subject.trim() || !body.trim()) {
    throw new OnboardingValidationError('메일 제목과 본문 템플릿을 먼저 저장해 주세요.');
  }
  const usesInviteLink = /\{\{(슬랙초대링크|slackInviteUrl)\}\}/.test(`${subject}\n${body}`);
  if (usesInviteLink && !settings.slackInviteUrl.trim()) {
    throw new OnboardingValidationError(
      '템플릿에 슬랙 초대 링크 변수가 포함되어 있습니다. 슬랙 초대 링크를 먼저 저장해 주세요.',
    );
  }
  return { subject, body };
}

async function loadCohortAndSettings(actor: string, cohortId: number) {
  return withDbError(async () => {
    const db = cmsDb();
    await requireAdmin(db, actor, 'admissions');
    const [cohortRows, settingsRows] = await Promise.all([
      db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).where(eq(cohorts.id, cohortId)).limit(1),
      db.select().from(admissionOnboardingSettings).where(eq(admissionOnboardingSettings.cohortId, cohortId)).limit(1),
    ]);
    const cohort = cohortRows.at(0);
    if (!cohort) throw new DatabaseError('P0002');
    const stored = settingsRows.at(0);
    const defaults = defaultOnboardingSettings(cohortId);
    const settings = stored
      ? {
          cohortId,
          slackInviteUrl: stored.slackInviteUrl,
          initialPassSubject: stored.initialPassSubject || defaults.initialPassSubject,
          initialPassBody: stored.initialPassBody || defaults.initialPassBody,
          waitlistPromotedSubject: stored.waitlistPromotedSubject || defaults.waitlistPromotedSubject,
          waitlistPromotedBody: stored.waitlistPromotedBody || defaults.waitlistPromotedBody,
          updatedAt: stored.updatedAt,
        }
      : defaults;
    return { cohort, settings };
  });
}

export async function sendOnboardingTestEmail(
  actor: string,
  input: { cohortId: number; templateKind: EmailTemplateKind; toEmail: string },
  sender: OnboardingMailSender = sendViaGmailSmtp,
): Promise<{ messageId: string }> {
  if (sender === sendViaGmailSmtp && !onboardingMailConfigured()) {
    throw new OnboardingValidationError(
      'Gmail 발송 환경 변수(DND_GMAIL_USER, DND_GMAIL_APP_PASSWORD)가 설정되지 않았습니다.',
    );
  }
  const { cohort, settings } = await loadCohortAndSettings(actor, input.cohortId);
  const template = selectTemplate(settings, input.templateKind);
  const vars = {
    name: '테스트 지원자',
    position: '프론트엔드',
    cohort: `${cohort.ordinal}기`,
    slackInviteUrl: settings.slackInviteUrl.trim(),
  };
  const subject = `[테스트] ${renderOnboardingTemplate(template.subject, vars).text}`;
  const rendered = renderOnboardingTemplate(template.body, vars);
  const sent = await sender({ to: input.toEmail.trim(), subject, text: rendered.text, html: rendered.html });
  await withDbError(() =>
    recordAudit(cmsDb(), actor, 'onboarding.test-email', `${input.cohortId}:${input.templateKind}`),
  );
  return sent;
}

export async function sendOnboardingEmails(
  actor: string,
  input: { cohortId: number; templateKind: EmailTemplateKind; memberIds: number[]; resend?: boolean },
  sender: OnboardingMailSender = sendViaGmailSmtp,
): Promise<{
  sent: number;
  failed: number;
  skipped: number;
  results: { memberId: number; outcome: 'sent' | 'failed' | 'skipped'; reason?: string }[];
}> {
  if (sender === sendViaGmailSmtp && !onboardingMailConfigured()) {
    throw new OnboardingValidationError(
      'Gmail 발송 환경 변수(DND_GMAIL_USER, DND_GMAIL_APP_PASSWORD)가 설정되지 않았습니다.',
    );
  }
  const { cohort, settings } = await loadCohortAndSettings(actor, input.cohortId);
  const template = selectTemplate(settings, input.templateKind);

  const uniqueIds = Array.from(new Set(input.memberIds));
  const { members, alreadySentIds } = await withDbError(async () => {
    const db = cmsDb();
    const [memberRows, sentRows] = await Promise.all([
      db
        .select({
          id: admissionOnboardingMembers.id,
          cohortId: admissionOnboardingMembers.cohortId,
          position: admissionOnboardingMembers.position,
          nameCiphertext: admissionOnboardingMembers.nameCiphertext,
          emailCiphertext: admissionOnboardingMembers.emailCiphertext,
          stage: admissionOnboardingMembers.stage,
          entrySource: admissionOnboardingMembers.entrySource,
        })
        .from(admissionOnboardingMembers)
        .where(
          and(
            eq(admissionOnboardingMembers.cohortId, input.cohortId),
            inArray(admissionOnboardingMembers.id, uniqueIds),
          ),
        ),
      db
        .select({ memberId: admissionOnboardingEmailLogs.memberId })
        .from(admissionOnboardingEmailLogs)
        .where(
          and(
            eq(admissionOnboardingEmailLogs.cohortId, input.cohortId),
            eq(admissionOnboardingEmailLogs.templateKind, input.templateKind),
            eq(admissionOnboardingEmailLogs.status, 'SENT'),
            inArray(admissionOnboardingEmailLogs.memberId, uniqueIds),
          ),
        ),
    ]);
    return { members: memberRows, alreadySentIds: new Set(sentRows.map((row) => row.memberId)) };
  });

  const memberById = new Map(members.map((row) => [row.id, row]));
  const results: { memberId: number; outcome: 'sent' | 'failed' | 'skipped'; reason?: string }[] = [];
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const memberId of uniqueIds) {
    const member = memberById.get(memberId);
    if (!member) {
      skipped += 1;
      results.push({ memberId, outcome: 'skipped', reason: '대상 없음' });
      continue;
    }
    if (member.stage !== 'CONFIRMED') {
      skipped += 1;
      results.push({ memberId, outcome: 'skipped', reason: '확정 합류자가 아님' });
      continue;
    }
    if (member.entrySource === 'INTERNAL') {
      skipped += 1;
      results.push({ memberId, outcome: 'skipped', reason: '내부 지원자는 자동 발송 제외' });
      continue;
    }
    if (member.entrySource !== input.templateKind) {
      skipped += 1;
      results.push({ memberId, outcome: 'skipped', reason: '템플릿 유형 불일치' });
      continue;
    }
    if (!input.resend && alreadySentIds.has(member.id)) {
      skipped += 1;
      results.push({ memberId, outcome: 'skipped', reason: '이미 발송 완료' });
      continue;
    }

    const name = decryptIdentity('name', member.nameCiphertext);
    const email = decryptIdentity('email', member.emailCiphertext);
    const vars = {
      name,
      position: positionKoreanLabels[member.position] ?? member.position,
      cohort: `${cohort.ordinal}기`,
      slackInviteUrl: settings.slackInviteUrl.trim(),
    };
    const subject = renderOnboardingTemplate(template.subject, vars).text;
    const rendered = renderOnboardingTemplate(template.body, vars);

    try {
      const response = await sender({ to: email, subject, text: rendered.text, html: rendered.html });
      await withDbError(() =>
        cmsDb().insert(admissionOnboardingEmailLogs).values({
          cohortId: input.cohortId,
          memberId: member.id,
          templateKind: input.templateKind,
          status: 'SENT',
          providerMessageId: response.messageId,
          errorMessage: null,
          sentBy: actor,
        }),
      );
      sent += 1;
      results.push({ memberId: member.id, outcome: 'sent' });
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 300) : '메일 발송 실패';
      await withDbError(() =>
        cmsDb().insert(admissionOnboardingEmailLogs).values({
          cohortId: input.cohortId,
          memberId: member.id,
          templateKind: input.templateKind,
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: reason,
          sentBy: actor,
        }),
      );
      failed += 1;
      results.push({ memberId: member.id, outcome: 'failed', reason });
    }
  }

  await withDbError(() =>
    recordAudit(cmsDb(), actor, 'onboarding.send-emails', `${input.cohortId}:${input.templateKind}:${sent}/${failed}`),
  );
  return { sent, failed, skipped, results };
}
