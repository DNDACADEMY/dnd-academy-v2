import { afterEach, expect, it, vi } from 'vitest';

import { decryptIdentity } from './identity';
import {
  organizerApplicationSource,
  parseOrganizerApplicationRows,
  syncOrganizerApplications,
} from './organizer-applications';
import { readSheetColumns } from './sheets';
import { rpc } from './supabase';

vi.mock('./sheets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sheets')>()),
  readSheetColumns: vi.fn<typeof readSheetColumns>(),
}));
vi.mock('./supabase', () => ({ rpc: vi.fn<typeof rpc>() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

const hourAt = '2026-12-02T04:00:00.000Z';
const serial = (Date.UTC(2026, 11, 2, 12, 34, 56) - Date.UTC(1899, 11, 30)) / 86_400_000;

it('keeps blank row positions aligned and converts source times to absolute times', () => {
  const rows = parseOrganizerApplicationRows(
    [
      [[serial], [], [serial]],
      [[' 가상 지원자 '], [], ['가상 지원자']],
      [['디자인'], [], ['개발']],
    ],
    'Asia/Dili',
  );
  expect(rows).toEqual([
    { row: 2, submittedAt: '2026-12-02T03:34:56.000Z', name: '가상 지원자', position: '디자인' },
    { row: 4, submittedAt: '2026-12-02T03:34:56.000Z', name: '가상 지원자', position: '개발' },
  ]);
  expect(() => parseOrganizerApplicationRows([[['잘못된 시간']], [['가상 지원자']], []], 'Asia/Dili')).toThrow(
    'Invalid submission timestamp',
  );
});

it('persists only the selected cells and encrypts the name; fetch errors never save an empty result', async () => {
  vi.stubEnv(
    'DND_ORGANIZER_APPLICATION_SOURCE',
    JSON.stringify({
      spreadsheetId: 'test_spreadsheet_identifier',
      tab: 'Test',
      timestampHeader: '접수',
      nameHeader: '이름',
      positionHeader: '분야',
      timeZone: 'Asia/Dili',
    }),
  );
  vi.stubEnv('DND_APP_ENCRYPTION_KEY', Buffer.alloc(32, 1).toString('base64'));
  const source = organizerApplicationSource()!;
  vi.mocked(readSheetColumns).mockResolvedValueOnce([[[serial]], [['가상 지원자']], [['디자인']]]);
  vi.mocked(rpc).mockResolvedValue(true);

  await expect(syncOrganizerApplications(source, hourAt)).resolves.toBe('saved');
  expect(readSheetColumns).toHaveBeenCalledExactlyOnceWith(source, ['접수', '이름', '분야']);
  const request = vi.mocked(rpc).mock.calls[0]?.[1];
  const [row] = request!.observation as [{ nameCiphertext: string; position: string }];
  expect(JSON.stringify(request)).not.toContain('가상 지원자');
  expect(decryptIdentity('organizer-applicant-name', row.nameCiphertext)).toBe('가상 지원자');
  expect(row.position).toBe('디자인');

  vi.mocked(readSheetColumns).mockRejectedValueOnce(new Error('Read error'));
  await expect(syncOrganizerApplications(source, hourAt)).resolves.toBe('unavailable');
  expect(rpc).toHaveBeenLastCalledWith('save_organizer_application_snapshot', {
    source: source.key,
    slot: hourAt,
    observation: null,
  });
});
