import { canAdmin } from '@/lib/cms/permissions';
import { readRegularMeetings, saveRegularMeetingSettingsIfCurrent } from '@/lib/cms/regular-meeting-repository';

import { POST } from './route';

vi.mock('@/lib/cms/permissions');
vi.mock('@/lib/cms/regular-meeting-repository', () => ({
  readRegularMeetings: vi.fn<typeof readRegularMeetings>(),
  saveRegularMeetingSettingsIfCurrent: vi.fn<typeof saveRegularMeetingSettingsIfCurrent>(),
}));

const settings = {
  revision: 7,
  enabled: false,
  approver_id: 'UAPPROVER',
  channel_id: 'CTEST',
  next_meeting_date: null,
  reminder_channel_id: null,
};

function save(input = settings) {
  return POST(
    new Request('https://dnd.ac/api/admin/regular-meetings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('actor');
});

it('저장 성공 후 DB 설정과 새 리비전을 반환한다', async () => {
  const saved = { ...settings, revision: 8, channel_id: 'CNEWCHANNEL' };
  vi.mocked(readRegularMeetings).mockResolvedValueOnce({ settings, meetings: [] });
  vi.mocked(saveRegularMeetingSettingsIfCurrent).mockResolvedValueOnce(saved);
  const response = await save({ ...settings, channel_id: saved.channel_id });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ settings: saved });
  expect(saveRegularMeetingSettingsIfCurrent).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedRevision: 7 }),
  );
});

it('브라우저가 이전 설정에서 시작한 경우 쓰기 전에 충돌을 반환한다', async () => {
  vi.mocked(readRegularMeetings).mockResolvedValueOnce({ settings, meetings: [] });
  expect((await save({ ...settings, revision: 6 })).status).toBe(409);
  expect(saveRegularMeetingSettingsIfCurrent).not.toHaveBeenCalled();
});

it('조회 이후 다른 저장이 먼저 반영된 경우 최신 설정을 반환한다', async () => {
  const latest = { ...settings, revision: 8, channel_id: 'CNEWCHANNEL' };
  vi.mocked(readRegularMeetings)
    .mockResolvedValueOnce({ settings, meetings: [] })
    .mockResolvedValueOnce({ settings: latest, meetings: [] });
  vi.mocked(saveRegularMeetingSettingsIfCurrent).mockResolvedValueOnce(null);
  const response = await save();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ settings: latest });
});
