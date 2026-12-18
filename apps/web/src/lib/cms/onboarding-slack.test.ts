import { beforeEach, expect, it, vi } from 'vitest';

import { cmsDb } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { encryptIdentity } from './identity';
import { OnboardingValidationError } from './onboarding-contract';
import { syncOnboardingSlack } from './onboarding-slack';
import { listSlackWorkspaceUsers } from './slack-bot';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, cmsDb: vi.fn<typeof cmsDb>() };
});
vi.mock('./db-helpers', () => ({
  requireAdmin: vi.fn<typeof requireAdmin>(),
  recordAudit: vi.fn<typeof recordAudit>(),
}));
vi.mock('./slack-bot', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./slack-bot')>();
  return { ...actual, listSlackWorkspaceUsers: vi.fn<typeof listSlackWorkspaceUsers>() };
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DND_APP_SEARCH_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.DND_APP_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
});

it('대소문자·공백을 정규화해 슬랙 입장·비활성화 필요·비활성화 완료를 동기화하고 수동 지정은 건너뛴다', async () => {
  const updates: unknown[] = [];
  const tx = {
    select: vi.fn<() => unknown>(() => ({
      from: () => ({
        where: async () => [
          {
            id: 1,
            stage: 'CONFIRMED',
            emailCiphertext: encryptIdentity('email', 'User@Gmail.com '),
            slackStatus: 'PENDING',
            slackUserId: null,
            slackManualOverride: false,
          },
          {
            id: 2,
            stage: 'WITHDRAWN',
            emailCiphertext: encryptIdentity('email', 'quit-active@example.test'),
            slackStatus: 'PENDING',
            slackUserId: null,
            slackManualOverride: false,
          },
          {
            id: 3,
            stage: 'WITHDRAWN',
            emailCiphertext: encryptIdentity('email', 'quit-deactivated@example.test'),
            slackStatus: 'DEACTIVATE_NEEDED',
            slackUserId: 'U3',
            slackManualOverride: false,
          },
          {
            id: 4,
            stage: 'CONFIRMED',
            emailCiphertext: encryptIdentity('email', 'manual@example.test'),
            slackStatus: 'JOINED',
            slackUserId: null,
            slackManualOverride: true,
          },
        ],
      }),
    })),
    update: vi.fn<() => unknown>(() => ({
      set: (payload: unknown) => {
        updates.push(payload);
        return { where: async () => undefined };
      },
    })),
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => cb(tx),
  } as unknown as ReturnType<typeof cmsDb>);
  vi.mocked(listSlackWorkspaceUsers).mockResolvedValueOnce([
    { id: 'U1', email: 'user@gmail.com', deleted: false },
    { id: 'U2', email: 'quit-active@example.test', deleted: false },
    { id: 'U3', email: 'quit-deactivated@example.test', deleted: true },
  ]);

  const result = await syncOnboardingSlack('admin-id', 16);
  expect(result).toEqual({
    checked: 3,
    joined: 1,
    deactivateNeeded: 1,
    deactivated: 1,
    pending: 0,
    skippedManual: 1,
  });
  expect(updates).toHaveLength(3);
  expect(updates[0]).toMatchObject({ slackStatus: 'JOINED', slackUserId: 'U1' });
  expect(updates[1]).toMatchObject({ slackStatus: 'DEACTIVATE_NEEDED', slackUserId: 'U2' });
  expect(updates[2]).toMatchObject({ slackStatus: 'DEACTIVATED', slackUserId: 'U3' });
});

it('슬랙 사용자 목록에 이메일 정보가 하나도 없으면 users:read.email 권한 안내 오류를 던진다', async () => {
  vi.mocked(listSlackWorkspaceUsers).mockResolvedValueOnce([
    { id: 'U1', email: null, deleted: false },
    { id: 'U2', email: null, deleted: false },
  ]);

  await expect(syncOnboardingSlack('admin-id', 16)).rejects.toThrow(/users:read\.email/);
  await expect(
    (async () => {
      vi.mocked(listSlackWorkspaceUsers).mockResolvedValueOnce([{ id: 'U1', email: null, deleted: false }]);
      return syncOnboardingSlack('admin-id', 16);
    })(),
  ).rejects.toBeInstanceOf(OnboardingValidationError);
});
