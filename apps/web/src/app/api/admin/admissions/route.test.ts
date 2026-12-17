import { expect, it, vi } from 'vitest';

import { readAdmissions, readAdmissionsSelection, writeAdmissions } from '@/lib/cms/admissions';
import { MissingApplicantsError } from '@/lib/cms/admissions-contract';
import { canAdmin } from '@/lib/cms/permissions';

import { POST } from './route';

vi.mock('@/lib/cms/admissions', () => ({
  readAdmissions: vi.fn<typeof readAdmissions>(),
  readAdmissionsSelection: vi.fn<typeof readAdmissionsSelection>(),
  writeAdmissions: vi.fn<typeof writeAdmissions>(),
}));
vi.mock('@/lib/cms/permissions', () => ({ canAdmin: vi.fn<typeof canAdmin>() }));

function jsonPost(body: unknown) {
  return new Request('https://dnd.ac/api/admin/admissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://dnd.ac' },
    body: JSON.stringify(body),
  });
}

it('명단에 없는 지원자가 있으면 행 번호와 이름·이메일을 422 응답으로 반환한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue('admin-id');
  vi.mocked(writeAdmissions).mockRejectedValueOnce(
    new MissingApplicantsError([{ row: 38, name: '가상지원자', email: 'missing@example.test' }]),
  );

  const response = await POST(
    jsonPost({
      action: 'results',
      eventId: 160016,
      rows: [{ name: '가상지원자', email: 'missing@example.test', status: 'PASSED' }],
    }),
  );

  expect(response.status).toBe(422);
  await expect(response.json()).resolves.toEqual({
    code: 'MISSING_APPLICANTS',
    missing: [{ row: 38, name: '가상지원자', email: 'missing@example.test' }],
    message:
      '지원자 명단에 없는 항목이 1건 있어 반영하지 않았습니다: 38행 가상지원자(missing@example.test). 지원자 등록 탭에서 먼저 등록해 주세요.',
  });
});

it('명단에 없는 지원자가 5건을 넘으면 앞 5건과 나머지 건수를 함께 표시한다', async () => {
  vi.mocked(canAdmin).mockResolvedValue('admin-id');
  const missing = Array.from({ length: 7 }, (_, index) => ({
    row: index + 1,
    name: `지원자${index + 1}`,
    email: `user${index + 1}@example.test`,
  }));
  vi.mocked(writeAdmissions).mockRejectedValueOnce(new MissingApplicantsError(missing));

  const response = await POST(
    jsonPost({
      action: 'results',
      eventId: 160016,
      rows: [{ name: '지원자1', email: 'user1@example.test', status: 'PASSED' }],
    }),
  );

  expect(response.status).toBe(422);
  const data = await response.json();
  expect(data.code).toBe('MISSING_APPLICANTS');
  expect(data.missing).toHaveLength(7);
  expect(data.message).toContain('7건');
  expect(data.message).toContain('1행 지원자1(user1@example.test)');
  expect(data.message).toContain('5행 지원자5(user5@example.test)');
  expect(data.message).toContain('외 2건');
  expect(data.message).not.toContain('6행');
});
