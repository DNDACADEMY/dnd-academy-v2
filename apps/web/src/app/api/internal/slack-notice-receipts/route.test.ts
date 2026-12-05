import { findScheduledSlackReceipt, SlackBotError, slackBotConfigured } from '@/lib/cms/slack-bot';
import { rpc } from '@/lib/cms/supabase';

import { POST } from './route';

vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  findScheduledSlackReceipt: vi.fn<typeof findScheduledSlackReceipt>(),
  slackBotConfigured: vi.fn<typeof slackBotConfigured>(),
}));
vi.mock('@/lib/cms/supabase');

const secret = 'test-worker-secret';
const claim = {
  delivery_ref: 'df0fec61-037c-4cc8-bdcc-4093ef23b2df',
  scheduled_at: '2026-12-04T04:31:00Z',
  channel_id: 'CTEST',
  revision: 4,
};
const standalone = '1782f9f8-000b-4b3e-8332-401215e5dfab';
const due = [
  { cohort_id: 42, week: 52, notice_id: null },
  { cohort_id: 42, week: null, notice_id: standalone },
];
const receiptTs = '1796358661.018919';

function trigger(token = secret) {
  return POST(
    new Request('https://dnd.ac/api/internal/slack-notice-receipts', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DND_SLACK_NOTICE_RECEIPTS_WORKER_SECRET', secret);
  vi.mocked(slackBotConfigured).mockReturnValue(true);
});
afterEach(() => vi.unstubAllEnvs());

it('does not read due notices without worker authorization', async () => {
  expect((await trigger('wrong')).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

it('confirms weekly and standalone messages only when Slack returns a matching receipt', async () => {
  vi.mocked(rpc)
    .mockResolvedValueOnce(due)
    .mockResolvedValueOnce(claim)
    .mockResolvedValueOnce({ state: 'sent' })
    .mockResolvedValueOnce(claim);
  vi.mocked(findScheduledSlackReceipt).mockResolvedValueOnce(receiptTs).mockResolvedValueOnce(null);

  const response = await trigger();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ checked: 2, confirmed: 1, failed: 0 });
  expect(rpc).toHaveBeenNthCalledWith(1, 'due_slack_notice_receipt_targets', { batch_size: 2 });
  expect(rpc).toHaveBeenNthCalledWith(2, 'claim_weekly_notice_receipt_check', { target_cohort: 42, target_week: 52 });
  expect(rpc).toHaveBeenNthCalledWith(3, 'record_weekly_notice_receipt', {
    target_cohort: 42,
    target_week: 52,
    expected_revision: 4,
    expected_ref: claim.delivery_ref,
    message_ts: receiptTs,
  });
  expect(rpc).toHaveBeenNthCalledWith(4, 'claim_standalone_notice_receipt_check', {
    target_cohort: 42,
    target_id: standalone,
  });
  expect(rpc).toHaveBeenCalledTimes(4);
});

it('leaves the reservation unchanged and stops the current batch on Slack rate limiting', async () => {
  vi.mocked(rpc).mockResolvedValueOnce(due).mockResolvedValueOnce(claim);
  vi.mocked(findScheduledSlackReceipt).mockRejectedValueOnce(new SlackBotError('rate_limited', 90));
  const response = await trigger();
  expect(response.status).toBe(503);
  expect(response.headers.get('Retry-After')).toBe('90');
  expect(await response.json()).toEqual({ checked: 1, confirmed: 0, failed: 1 });
  expect(rpc).toHaveBeenCalledTimes(2);
});
