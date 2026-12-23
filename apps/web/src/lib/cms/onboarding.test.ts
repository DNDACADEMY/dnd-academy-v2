import { beforeEach, expect, it, vi } from 'vitest';

import { cmsDb } from './db';
import { recordAudit, requireAdmin, requireAdminRead } from './db-helpers';
import { blindIndex, encryptIdentity } from './identity';
import {
  deleteOnboardingMember,
  demoteOnboardingMember,
  promoteOnboardingMember,
  readOnboardingWorkspace,
  syncOnboardingFromEvent,
  withdrawOnboardingMember,
} from './onboarding';
import { OnboardingValidationError } from './onboarding-contract';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, cmsDb: vi.fn<typeof cmsDb>() };
});
vi.mock('./db-helpers', () => ({
  requireAdmin: vi.fn<typeof requireAdmin>(),
  requireAdminRead: vi.fn<typeof requireAdminRead>(),
  recordAudit: vi.fn<typeof recordAudit>(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DND_APP_SEARCH_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.DND_APP_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
});

it('발표 결과에서 합격자·예비자를 불러올 때 기존 멤버는 건너뛰고 신규 인원만 삽입한다', async () => {
  const inserted: unknown[] = [];
  let selectStep = 0;
  const tx = {
    select: vi.fn<() => unknown>(() => {
      selectStep += 1;
      if (selectStep === 1) {
        return {
          from: () => ({
            where: () => ({
              limit: async () => [{ id: 160016, cohortId: 16 }],
            }),
          }),
        };
      }
      if (selectStep === 2) {
        return {
          from: () => ({
            innerJoin: () => ({
              where: async () => [
                {
                  applicationId: 10,
                  position: 'DESIGNER',
                  nameCiphertext: encryptIdentity('name', '기존합격자'),
                  emailCiphertext: encryptIdentity('email', 'exist@example.test'),
                  nameHmac: blindIndex('name', '기존합격자'),
                  emailHmac: blindIndex('email', 'exist@example.test'),
                  status: 'PASSED',
                  waitlistRank: null,
                },
                {
                  applicationId: 11,
                  position: 'DESIGNER',
                  nameCiphertext: encryptIdentity('name', '신규예비자'),
                  emailCiphertext: encryptIdentity('email', 'wait@example.test'),
                  nameHmac: blindIndex('name', '신규예비자'),
                  emailHmac: blindIndex('email', 'wait@example.test'),
                  status: 'WAITLISTED',
                  waitlistRank: 1,
                },
              ],
            }),
          }),
        };
      }
      return {
        from: () => ({
          where: async () => [
            {
              applicationId: 10,
              nameHmac: blindIndex('name', '기존합격자'),
              emailHmac: blindIndex('email', 'exist@example.test'),
            },
          ],
        }),
      };
    }),
    insert: vi.fn<() => unknown>(() => ({
      values: (rows: unknown) => {
        inserted.push(rows);
        return {
          onConflictDoNothing: () => ({
            returning: async () => [{ id: 50 }],
          }),
        };
      },
    })),
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => cb(tx),
  } as unknown as ReturnType<typeof cmsDb>);

  const result = await syncOnboardingFromEvent('admin-id', 16, 160016);
  expect(result).toEqual({ imported: 1, skipped: 1 });
  expect(inserted[0]).toEqual([
    expect.objectContaining({
      cohortId: 16,
      applicationId: 11,
      stage: 'WAITLIST',
      entrySource: 'WAITLIST',
      waitlistRank: 1,
    }),
  ]);
});

it('슬랙 입장 상태인 확정자를 포기 처리하면 슬랙 상태를 DEACTIVATE_NEEDED로 자동 전환한다', async () => {
  const updates: unknown[] = [];
  const tx = {
    select: vi.fn<() => unknown>(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ id: 1, stage: 'CONFIRMED', slackStatus: 'JOINED' }],
        }),
      }),
    })),
    update: vi.fn<() => unknown>(() => ({
      set: (payload: unknown) => {
        updates.push(payload);
        return {
          where: () => ({
            returning: async () => [{ id: 1 }],
          }),
        };
      },
    })),
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => cb(tx),
  } as unknown as ReturnType<typeof cmsDb>);

  await withdrawOnboardingMember('admin-id', 16, 1);
  expect(updates[0]).toMatchObject({ stage: 'WITHDRAWN', slackStatus: 'DEACTIVATE_NEEDED' });
});

it('추합 승격은 예비순위를 유지하고, 추합 메일 발송 후에는 추합 취소를 차단한다', async () => {
  const updates: unknown[] = [];
  let mode: 'promote' | 'demote-sent' = 'promote';
  const tx = {
    select: vi.fn<() => unknown>(() => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            if (mode === 'promote') return [{ id: 2, stage: 'WAITLIST', entrySource: 'WAITLIST', waitlistRank: 1 }];
            if (updates.length === 1) return [{ id: 2, stage: 'CONFIRMED', entrySource: 'WAITLIST_PROMOTED' }];
            return [{ id: 99 }];
          },
        }),
      }),
    })),
    update: vi.fn<() => unknown>(() => ({
      set: (payload: unknown) => {
        updates.push(payload);
        return {
          where: () => ({
            returning: async () => [{ id: 2 }],
          }),
        };
      },
    })),
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => cb(tx),
  } as unknown as ReturnType<typeof cmsDb>);

  await promoteOnboardingMember('admin-id', 16, 2);
  expect(updates[0]).toMatchObject({ stage: 'CONFIRMED', entrySource: 'WAITLIST_PROMOTED' });

  mode = 'demote-sent';
  let demoteSelect = 0;
  tx.select = vi.fn<() => unknown>(() => {
    demoteSelect += 1;
    if (demoteSelect === 1) {
      return {
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 2, stage: 'CONFIRMED', entrySource: 'WAITLIST_PROMOTED' }],
          }),
        }),
      };
    }
    return {
      from: () => ({
        where: () => ({
          limit: async () => [{ id: 99 }],
        }),
      }),
    };
  });

  await expect(demoteOnboardingMember('admin-id', 16, 2)).rejects.toBeInstanceOf(OnboardingValidationError);
});

it('내부 지원자가 아니거나 메일 발송 이력이 있는 멤버는 삭제할 수 없다', async () => {
  const tx = {
    select: vi.fn<() => unknown>(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ id: 3, entrySource: 'INITIAL_PASS' }],
        }),
      }),
    })),
    delete: vi.fn<() => unknown>(),
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => cb(tx),
  } as unknown as ReturnType<typeof cmsDb>);

  await expect(deleteOnboardingMember('admin-id', 16, 3)).rejects.toBeInstanceOf(OnboardingValidationError);
  expect(tx.delete).not.toHaveBeenCalled();
});

it('요약 집계에서 내부 지원자는 확정 인원에 포함하되 메일 미발송 집계에서는 제외한다', async () => {
  let selectStep = 0;
  const db = {
    select: vi.fn<() => unknown>(() => {
      selectStep += 1;
      if (selectStep === 1) {
        return {
          from: () => ({
            where: () => ({
              limit: async () => [{ id: 16, ordinal: 16 }],
            }),
          }),
        };
      }
      if (selectStep === 2) {
        return {
          from: () => ({
            where: () => ({
              limit: async () => [],
            }),
          }),
        };
      }
      if (selectStep === 3) {
        return {
          from: () => ({
            where: () => ({
              orderBy: async () => [
                {
                  id: 1,
                  cohortId: 16,
                  applicationId: 10,
                  position: 'BACKEND',
                  nameCiphertext: encryptIdentity('name', '김최초'),
                  emailCiphertext: encryptIdentity('email', 'first@example.test'),
                  stage: 'CONFIRMED',
                  entrySource: 'INITIAL_PASS',
                  waitlistRank: null,
                  slackStatus: 'PENDING',
                  slackUserId: null,
                  slackManualOverride: false,
                  otStatus: 'PENDING',
                  memo: '',
                },
                {
                  id: 2,
                  cohortId: 16,
                  applicationId: null,
                  position: 'BACKEND',
                  nameCiphertext: encryptIdentity('name', '이내부'),
                  emailCiphertext: encryptIdentity('email', 'internal@example.test'),
                  stage: 'CONFIRMED',
                  entrySource: 'INTERNAL',
                  waitlistRank: null,
                  slackStatus: 'JOINED',
                  slackUserId: 'U1',
                  slackManualOverride: false,
                  otStatus: 'ATTENDING',
                  memo: '',
                },
              ],
            }),
          }),
        };
      }
      if (selectStep === 6) {
        return {
          from: () => ({
            innerJoin: () => ({
              where: async () => [],
            }),
          }),
        };
      }
      return {
        from: () => ({
          where: () => ({
            orderBy: async () => [],
          }),
        }),
      };
    }),
  };
  vi.mocked(cmsDb).mockReturnValue(db as unknown as ReturnType<typeof cmsDb>);

  const workspace = await readOnboardingWorkspace('admin-id', 16);
  expect(workspace.summary.confirmed).toBe(2);
  expect(workspace.summary.emailUnsent).toBe(1);
  expect(workspace.summary.slackPending).toBe(1);
});
