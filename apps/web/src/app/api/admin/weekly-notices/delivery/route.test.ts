import { canAdmin } from '@/lib/cms/permissions';
import { readSentNotice } from '@/lib/cms/slack-notice-repository';

import { POST } from './route';

vi.mock('@/lib/cms/permissions');
vi.mock('@/lib/cms/slack-notice-repository');

function checkRequest(site = 'same-origin') {
  return new Request('https://dnd.ac/api/admin/weekly-notices/delivery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': site },
    body: JSON.stringify({ cohortId: 42, week: 52, message_ts: '1796358669.000000' }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('content-admin');
});

it('checks permissions before reading the stored receipt', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await POST(checkRequest())).status).toBe(403);
  expect((await POST(checkRequest('cross-site'))).status).toBe(415);
  expect(readSentNotice).not.toHaveBeenCalled();
});

it('reads the server-confirmed receipt without requiring a Slack token', async () => {
  vi.mocked(readSentNotice).mockResolvedValue(null);
  await expect((await POST(checkRequest())).json()).resolves.toEqual({ notice: null });
  expect(readSentNotice).toHaveBeenCalledExactlyOnceWith({ cohortId: 42, week: 52 });
});
