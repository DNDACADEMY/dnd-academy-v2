import { beforeEach, expect, it, vi } from 'vitest';

import { canAdmin } from '@/lib/cms/permissions';
import { findScheduledSlackReceipt, SlackBotError, slackBotConfigured } from '@/lib/cms/slack-bot';
import { database, rpc } from '@/lib/cms/supabase';

import { POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cms/permissions');
vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  findScheduledSlackReceipt: vi.fn<typeof findScheduledSlackReceipt>(),
  slackBotConfigured: vi.fn<typeof slackBotConfigured>(),
}));
vi.mock('@/lib/cms/supabase');

const due = new Date('2026-12-04T04:31:00Z');
const claim = {
  delivery_ref: 'df0fec61-037c-4cc8-bdcc-4093ef23b2df',
  scheduled_at: due.toISOString(),
  channel_id: 'CTEST',
  revision: 4,
};
const key = { target_cohort: 42, target_week: 52 };
const receiptTs = '1796358661.018919';

function checkRequest({ crossSite = false } = {}) {
  return new Request('https://dnd.ac/api/admin/weekly-notices/delivery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': crossSite ? 'cross-site' : 'same-origin' },
    body: JSON.stringify({ cohortId: 42, week: 52, message_ts: '1796358669.000000' }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(canAdmin).mockResolvedValue('content-admin');
  vi.mocked(slackBotConfigured).mockReturnValue(true);
});

it('checks permissions before reading the reservation or contacting Slack', async () => {
  vi.mocked(canAdmin).mockResolvedValue(null);
  expect((await POST(checkRequest())).status).toBe(403);
  expect((await POST(checkRequest({ crossSite: true }))).status).toBe(415);
  expect(rpc).not.toHaveBeenCalled();
  expect(findScheduledSlackReceipt).not.toHaveBeenCalled();
});

it('only saves a Slack receipt found for the claimed record', async () => {
  vi.mocked(rpc).mockResolvedValueOnce(claim).mockResolvedValueOnce(null);
  vi.mocked(findScheduledSlackReceipt).mockResolvedValue(receiptTs);
  const sent = { state: 'sent', slack_ts: receiptTs };
  const rows = { select: () => rows, eq: () => rows, maybeSingle: async () => ({ data: sent, error: null }) };
  vi.mocked(database).mockReturnValue({ from: () => rows } as unknown as ReturnType<typeof database>);

  await expect((await POST(checkRequest())).json()).resolves.toEqual({ notice: sent });
  expect(findScheduledSlackReceipt).toHaveBeenCalledExactlyOnceWith(
    'CTEST',
    +due,
    claim.delivery_ref,
    expect.any(Number),
  );
  expect(rpc).toHaveBeenNthCalledWith(1, 'claim_weekly_notice_receipt_check', key);
  expect(rpc).toHaveBeenNthCalledWith(2, 'record_weekly_notice_receipt', {
    ...key,
    expected_revision: 4,
    expected_ref: claim.delivery_ref,
    message_ts: receiptTs,
  });
});

it('does not write a delivery receipt if Slack has no matching message or asks to wait', async () => {
  vi.mocked(rpc).mockResolvedValue(claim);
  vi.mocked(findScheduledSlackReceipt)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new SlackBotError('rate_limited', 90));
  await expect((await POST(checkRequest())).json()).resolves.toEqual({ notice: null });
  const limited = await POST(checkRequest());
  expect(limited.status).toBe(503);
  expect(limited.headers.get('Retry-After')).toBe('90');
  expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual([
    'claim_weekly_notice_receipt_check',
    'claim_weekly_notice_receipt_check',
  ]);
});
