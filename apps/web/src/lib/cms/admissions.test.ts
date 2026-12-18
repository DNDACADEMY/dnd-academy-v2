import { beforeEach, expect, it, vi } from 'vitest';

import { writeAdmissions } from './admissions';
import { MissingApplicantsError } from './admissions-contract';
import { cmsDb } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { blindIndex } from './identity';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, cmsDb: vi.fn<typeof cmsDb>() };
});
vi.mock('./db-helpers', () => ({
  requireAdmin: vi.fn<typeof requireAdmin>(),
  recordAudit: vi.fn<typeof recordAudit>(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DND_APP_SEARCH_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.DND_APP_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
});

function mockResultsTx(
  existingApplicants: { id: number; position?: string; nameHmac: string; emailHmac: string }[],
  options?: { insertedApplicantIds?: number[] },
) {
  const insertedIds = [...(options?.insertedApplicantIds ?? [])];
  const insertedPayloads: unknown[] = [];
  const insert = vi.fn<() => unknown>(() => ({
    values: (payload: unknown) => {
      insertedPayloads.push(payload);
      if (Array.isArray(payload)) {
        return {
          onConflictDoNothing: () => ({
            returning: async () =>
              payload.map((item: { nameHmac: string; emailHmac: string }) => ({
                id: insertedIds.shift() ?? 999,
                nameHmac: item.nameHmac,
                emailHmac: item.emailHmac,
              })),
          }),
        };
      }
      return {
        onConflictDoUpdate: () => ({
          returning: async () => [{ applicationId: (payload as { applicationId: number }).applicationId }],
        }),
      };
    },
  }));
  let selectCount = 0;
  const tx = {
    select: vi.fn<() => unknown>(() => {
      selectCount += 1;
      if (selectCount === 1) {
        return {
          from: () => ({
            where: () => ({
              for: () => ({
                limit: async () => [{ id: 160016, cohortId: 16 }],
              }),
            }),
          }),
        };
      }
      return {
        from: () => ({
          where: async () => existingApplicants.map((row) => ({ position: 'DESIGNER', ...row })),
        }),
      };
    }),
    insert,
  };
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (callback: (executor: typeof tx) => Promise<unknown>) => callback(tx),
  } as unknown as ReturnType<typeof cmsDb>);
  return { tx, insert, insertedPayloads };
}

it('결과 반영 시 지원자 명단에 없는 행이 있으면 insert 없이 MissingApplicantsError를 던진다', async () => {
  const { insert } = mockResultsTx([
    { id: 101, nameHmac: blindIndex('name', '기존지원자'), emailHmac: blindIndex('email', 'exist@example.test') },
  ]);

  await expect(
    writeAdmissions('admin-id', {
      action: 'results',
      eventId: 160016,
      rows: [
        { name: '기존지원자', email: 'exist@example.test', status: 'PASSED' },
        { name: '누락지원자', email: 'missing@example.test', status: 'FAILED' },
      ],
    }),
  ).rejects.toMatchObject({
    name: MissingApplicantsError.name,
    missing: [{ row: 2, name: '누락지원자', email: 'missing@example.test' }],
  });

  expect(insert).not.toHaveBeenCalled();
  expect(recordAudit).not.toHaveBeenCalled();
});

it('직군을 지정해 결과를 반영하면 명단에 없는 지원자를 해당 직군으로 등록하고 결과를 함께 저장한다', async () => {
  const { insertedPayloads } = mockResultsTx(
    [
      {
        id: 101,
        position: 'DESIGNER',
        nameHmac: blindIndex('name', '기존지원자'),
        emailHmac: blindIndex('email', 'exist@example.test'),
      },
    ],
    { insertedApplicantIds: [202] },
  );

  const result = await writeAdmissions('admin-id', {
    action: 'results',
    eventId: 160016,
    position: 'DESIGNER',
    rows: [
      { name: '기존지원자', email: 'exist@example.test', status: 'PASSED', waitlistRank: 3 },
      { name: '신규지원자', email: 'new@example.test', status: 'WAITLISTED', waitlistRank: 1 },
    ],
  });

  expect(result).toEqual({ outcome: 'saved', changed: 2 });
  expect(insertedPayloads[0]).toEqual([
    expect.objectContaining({
      cohortId: 16,
      position: 'DESIGNER',
      nameHmac: blindIndex('name', '신규지원자'),
      emailHmac: blindIndex('email', 'new@example.test'),
    }),
  ]);
  expect(insertedPayloads[1]).toMatchObject({
    eventId: 160016,
    applicationId: 101,
    status: 'PASSED',
    waitlistRank: null,
  });
  expect(insertedPayloads[2]).toMatchObject({
    eventId: 160016,
    applicationId: 202,
    status: 'WAITLISTED',
    waitlistRank: 1,
  });
  expect(recordAudit).toHaveBeenCalledWith(expect.anything(), 'admin-id', 'applicants', '16:1');
});

it('직군을 지정해 결과를 반영할 때 다른 직군으로 등록된 지원자가 있으면 conflict를 반환한다', async () => {
  const { insert } = mockResultsTx([
    {
      id: 101,
      position: 'BACKEND',
      nameHmac: blindIndex('name', '타직군지원자'),
      emailHmac: blindIndex('email', 'other@example.test'),
    },
  ]);

  const result = await writeAdmissions('admin-id', {
    action: 'results',
    eventId: 160016,
    position: 'DESIGNER',
    rows: [{ name: '타직군지원자', email: 'other@example.test', status: 'PASSED' }],
  });

  expect(result).toEqual({ outcome: 'conflict' });
  expect(insert).not.toHaveBeenCalled();
});
