import { beforeEach, expect, it, vi } from 'vitest';

import { cmsDb } from './db';
import { recordAudit, requireAdminRead } from './db-helpers';
import { encryptIdentity } from './identity';
import { OnboardingValidationError } from './onboarding-contract';
import { renderOnboardingTemplate, sendOnboardingEmails, type OnboardingMailSender } from './onboarding-mailer';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, cmsDb: vi.fn<typeof cmsDb>() };
});
vi.mock('./db-helpers', () => ({
  requireAdminRead: vi.fn<typeof requireAdminRead>(),
  recordAudit: vi.fn<typeof recordAudit>(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DND_APP_SEARCH_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.DND_APP_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
  process.env.DND_GMAIL_USER = 'contact.dnd.ac@gmail.com';
  process.env.DND_GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
});

it('템플릿 변수를 치환하고 HTML 특수문자를 이스케이프한다', () => {
  const rendered = renderOnboardingTemplate(
    '안녕하세요 {{이름}}({{name}})님!\n{{기수}} {{직군}} 합류 링크: {{슬랙초대링크}}',
    {
      name: '<script>김지원</script>',
      position: '디자인',
      cohort: '16기',
      slackInviteUrl: 'https://join.slack.com/t/dnd/shared_invite/abc',
    },
  );
  expect(rendered.text).toContain('안녕하세요 <script>김지원</script>(<script>김지원</script>)님!');
  expect(rendered.text).toContain('16기 디자인 합류 링크: https://join.slack.com/t/dnd/shared_invite/abc');
  expect(rendered.html).toContain('&lt;script&gt;김지원&lt;/script&gt;');
  expect(rendered.html).toContain('<br />');
  expect(rendered.html).not.toContain('<script>');
});

it('템플릿에 슬랙 초대 링크 변수가 있는데 링크가 비어 있으면 422 오류를 던진다', async () => {
  let selectStep = 0;
  const db = {
    select: vi.fn<() => unknown>(() => {
      selectStep += 1;
      if (selectStep === 1) {
        return { from: () => ({ where: () => ({ limit: async () => [{ id: 16, ordinal: 16 }] }) }) };
      }
      return {
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                cohortId: 16,
                slackInviteUrl: '',
                initialPassSubject: '[DND {{기수}}] 합격',
                initialPassBody: '링크: {{슬랙초대링크}}',
                waitlistPromotedSubject: '',
                waitlistPromotedBody: '',
              },
            ],
          }),
        }),
      };
    }),
  };
  vi.mocked(cmsDb).mockReturnValue(db as unknown as ReturnType<typeof cmsDb>);

  const sender = vi.fn<OnboardingMailSender>();
  await expect(
    sendOnboardingEmails('admin-id', { cohortId: 16, templateKind: 'INITIAL_PASS', memberIds: [1] }, sender),
  ).rejects.toBeInstanceOf(OnboardingValidationError);
  expect(sender).not.toHaveBeenCalled();
});

it('내부 지원자·예비자·포기자·기발송자를 차단/건너뛰고 부분 실패 시 건별 이력을 즉시 저장한다', async () => {
  const insertedLogs: unknown[] = [];
  let selectStep = 0;
  const db = {
    select: vi.fn<() => unknown>(() => {
      selectStep += 1;
      if (selectStep === 1) {
        return { from: () => ({ where: () => ({ limit: async () => [{ id: 16, ordinal: 16 }] }) }) };
      }
      if (selectStep === 2) {
        return {
          from: () => ({
            where: () => ({
              limit: async () => [
                {
                  cohortId: 16,
                  slackInviteUrl: 'https://join.slack.com/t/dnd/shared_invite/ok',
                  initialPassSubject: '[DND {{기수}}] 합격 안내',
                  initialPassBody: '{{이름}}님 {{슬랙초대링크}}',
                  waitlistPromotedSubject: '',
                  waitlistPromotedBody: '',
                },
              ],
            }),
          }),
        };
      }
      if (selectStep === 3) {
        return {
          from: () => ({
            where: async () => [
              {
                id: 1,
                cohortId: 16,
                position: 'DESIGNER',
                nameCiphertext: encryptIdentity('name', '김성공'),
                emailCiphertext: encryptIdentity('email', 'ok@example.test'),
                stage: 'CONFIRMED',
                entrySource: 'INITIAL_PASS',
              },
              {
                id: 2,
                cohortId: 16,
                position: 'DESIGNER',
                nameCiphertext: encryptIdentity('name', '이실패'),
                emailCiphertext: encryptIdentity('email', 'fail@example.test'),
                stage: 'CONFIRMED',
                entrySource: 'INITIAL_PASS',
              },
              {
                id: 3,
                cohortId: 16,
                position: 'DESIGNER',
                nameCiphertext: encryptIdentity('name', '박기발송'),
                emailCiphertext: encryptIdentity('email', 'already@example.test'),
                stage: 'CONFIRMED',
                entrySource: 'INITIAL_PASS',
              },
              {
                id: 4,
                cohortId: 16,
                position: 'BACKEND',
                nameCiphertext: encryptIdentity('name', '최내부'),
                emailCiphertext: encryptIdentity('email', 'internal@example.test'),
                stage: 'CONFIRMED',
                entrySource: 'INTERNAL',
              },
              {
                id: 5,
                cohortId: 16,
                position: 'FRONTEND',
                nameCiphertext: encryptIdentity('name', '정예비'),
                emailCiphertext: encryptIdentity('email', 'wait@example.test'),
                stage: 'WAITLIST',
                entrySource: 'WAITLIST',
              },
            ],
          }),
        };
      }
      return {
        from: () => ({
          where: async () => [{ memberId: 3 }],
        }),
      };
    }),
    insert: vi.fn<() => unknown>(() => ({
      values: async (row: unknown) => {
        insertedLogs.push(row);
      },
    })),
  };
  vi.mocked(cmsDb).mockReturnValue(db as unknown as ReturnType<typeof cmsDb>);

  const sender = vi
    .fn<OnboardingMailSender>()
    .mockResolvedValueOnce({ messageId: '<msg-1@dnd.ac>' })
    .mockRejectedValueOnce(new Error('SMTP 550 mailbox unavailable'));

  const result = await sendOnboardingEmails(
    'admin-id',
    { cohortId: 16, templateKind: 'INITIAL_PASS', memberIds: [1, 2, 3, 4, 5] },
    sender,
  );

  expect(result.sent).toBe(1);
  expect(result.failed).toBe(1);
  expect(result.skipped).toBe(3);
  expect(sender).toHaveBeenCalledTimes(2);
  expect(insertedLogs).toHaveLength(2);
  expect(insertedLogs[0]).toMatchObject({ memberId: 1, status: 'SENT', providerMessageId: '<msg-1@dnd.ac>' });
  expect(insertedLogs[1]).toMatchObject({
    memberId: 2,
    status: 'FAILED',
    errorMessage: 'SMTP 550 mailbox unavailable',
  });
});
