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

it('returns the database settings and their new revision after a successful save', async () => {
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

it('returns a conflict before writing when the browser started from older settings', async () => {
  vi.mocked(readRegularMeetings).mockResolvedValueOnce({ settings, meetings: [] });
  expect((await save({ ...settings, revision: 6 })).status).toBe(409);
  expect(saveRegularMeetingSettingsIfCurrent).not.toHaveBeenCalled();
});

it('returns the latest settings if another save won the race after the read', async () => {
  const latest = { ...settings, revision: 8, channel_id: 'CNEWCHANNEL' };
  vi.mocked(readRegularMeetings)
    .mockResolvedValueOnce({ settings, meetings: [] })
    .mockResolvedValueOnce({ settings: latest, meetings: [] });
  vi.mocked(saveRegularMeetingSettingsIfCurrent).mockResolvedValueOnce(null);
  const response = await save();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ settings: latest });
});
