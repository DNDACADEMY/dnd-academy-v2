import { beforeEach, expect, it, vi } from 'vitest';

import { DatabaseError } from '@/lib/cms/db';
import {
  addInternalOnboardingMember,
  deleteOnboardingMember,
  demoteOnboardingMember,
  importInternalOnboardingMembers,
  promoteOnboardingMember,
  readOnboardingWorkspace,
  restoreOnboardingMember,
  saveOnboardingSettings,
  syncOnboardingFromEvent,
  updateInternalOnboardingMember,
  updateOnboardingMember,
  withdrawOnboardingMember,
} from '@/lib/cms/onboarding';
import { OnboardingValidationError } from '@/lib/cms/onboarding-contract';
import { sendOnboardingEmails, sendOnboardingTestEmail } from '@/lib/cms/onboarding-mailer';
import { syncOnboardingSlack } from '@/lib/cms/onboarding-slack';
import { canAdmin } from '@/lib/cms/permissions';

import { GET, POST } from './route';

vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));
vi.mock('@/lib/cms/onboarding', () => ({
  readOnboardingWorkspace: vi.fn<typeof readOnboardingWorkspace>(),
  syncOnboardingFromEvent: vi.fn<typeof syncOnboardingFromEvent>(),
  saveOnboardingSettings: vi.fn<typeof saveOnboardingSettings>(),
  addInternalOnboardingMember: vi.fn<typeof addInternalOnboardingMember>(),
  importInternalOnboardingMembers: vi.fn<typeof importInternalOnboardingMembers>(),
  updateInternalOnboardingMember: vi.fn<typeof updateInternalOnboardingMember>(),
  deleteOnboardingMember: vi.fn<typeof deleteOnboardingMember>(),
  updateOnboardingMember: vi.fn<typeof updateOnboardingMember>(),
  promoteOnboardingMember: vi.fn<typeof promoteOnboardingMember>(),
  demoteOnboardingMember: vi.fn<typeof demoteOnboardingMember>(),
  withdrawOnboardingMember: vi.fn<typeof withdrawOnboardingMember>(),
  restoreOnboardingMember: vi.fn<typeof restoreOnboardingMember>(),
}));
vi.mock('@/lib/cms/onboarding-mailer', () => ({
  sendOnboardingTestEmail: vi.fn<typeof sendOnboardingTestEmail>(),
  sendOnboardingEmails: vi.fn<typeof sendOnboardingEmails>(),
}));
vi.mock('@/lib/cms/onboarding-slack', () => ({
  syncOnboardingSlack: vi.fn<typeof syncOnboardingSlack>(),
}));

beforeEach(() => vi.clearAllMocks());

function jsonPost(body: unknown) {
  return new Request('https://dnd.ac/api/admin/admissions/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://dnd.ac' },
    body: JSON.stringify(body),
  });
}

it('모집 권한이 없으면 GET/POST 모두 403을 반환한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await GET(new Request('https://dnd.ac/api/admin/admissions/onboarding?cohortId=16'))).status).toBe(403);
  expect((await POST(jsonPost({ action: 'sync-slack', cohortId: 16 }))).status).toBe(403);
});

it('OnboardingValidationError는 422로, 중복 키(23505)는 409로 매핑한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue('admin-id');
  vi.mocked(demoteOnboardingMember).mockRejectedValueOnce(new OnboardingValidationError('이미 메일이 발송되었습니다.'));
  vi.mocked(addInternalOnboardingMember).mockRejectedValueOnce(new DatabaseError('23505'));

  const validation = await POST(jsonPost({ action: 'demote', cohortId: 16, memberId: 2 }));
  expect(validation.status).toBe(422);
  await expect(validation.json()).resolves.toEqual({ message: '이미 메일이 발송되었습니다.' });

  const duplicate = await POST(
    jsonPost({
      action: 'add-internal',
      cohortId: 16,
      name: '김내부',
      email: 'dup@example.test',
      position: 'BACKEND',
    }),
  );
  expect(duplicate.status).toBe(409);
});

it('sync-from-event, sync-slack, send-emails 액션을 정상 라우팅한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue('admin-id');
  vi.mocked(syncOnboardingFromEvent).mockResolvedValueOnce({ imported: 5, skipped: 1 });
  vi.mocked(syncOnboardingSlack).mockResolvedValueOnce({
    checked: 5,
    joined: 3,
    deactivateNeeded: 0,
    deactivated: 0,
    pending: 2,
    skippedManual: 0,
  });
  vi.mocked(sendOnboardingEmails).mockResolvedValueOnce({ sent: 2, failed: 0, skipped: 0, results: [] });

  expect((await POST(jsonPost({ action: 'sync-from-event', cohortId: 16, eventId: 160016 }))).status).toBe(200);
  expect((await POST(jsonPost({ action: 'sync-slack', cohortId: 16 }))).status).toBe(200);
  expect(
    (await POST(jsonPost({ action: 'send-emails', cohortId: 16, templateKind: 'INITIAL_PASS', memberIds: [1, 2] })))
      .status,
  ).toBe(200);
});
