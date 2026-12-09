import { findScheduledSlackReceipt, SlackBotError, slackBotConfigured } from '@/lib/cms/slack-bot';
import type { WeeklyNotice } from '@/lib/cms/slack-notice-contract';
import { claimNoticeReceiptCheck, listDueNoticeReceipts, recordNoticeReceipt } from '@/lib/cms/slack-notice-repository';

import { POST } from './route';

vi.mock('@/lib/cms/slack-bot', async (original) => ({
  ...(await original<typeof import('@/lib/cms/slack-bot')>()),
  findScheduledSlackReceipt: vi.fn<typeof findScheduledSlackReceipt>(),
  slackBotConfigured: vi.fn<typeof slackBotConfigured>(),
}));
vi.mock('@/lib/cms/slack-notice-repository', () => ({
  claimNoticeReceiptCheck: vi.fn<typeof claimNoticeReceiptCheck>(),
  listDueNoticeReceipts: vi.fn<typeof listDueNoticeReceipts>(),
  recordNoticeReceipt: vi.fn<typeof recordNoticeReceipt>(),
}));

const secret = 'test-worker-secret';
const claim: WeeklyNotice = {
  cohort_id: 42,
  week: 52,
  title: '공지',
  body: '본문',
  state: 'scheduled',
  slack_ts: null,
  sent_at: null,
  slack_scheduled_id: 'Q123',
  delivery_ref: 'df0fec61-037c-4cc8-bdcc-4093ef23b2df',
  scheduled_at: '2026-12-04T04:31:00Z',
  channel_id: 'CTEST',
  revision: 4,
};
const standalone = '1782f9f8-000b-4b3e-8332-401215e5dfab';
const due = [
  { cohortId: 42, week: 52 },
  { cohortId: 42, noticeId: standalone },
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
  expect(listDueNoticeReceipts).not.toHaveBeenCalled();
});

it('confirms weekly and standalone messages only when Slack returns a matching receipt', async () => {
  vi.mocked(listDueNoticeReceipts).mockResolvedValueOnce(due);
  vi.mocked(claimNoticeReceiptCheck).mockResolvedValueOnce(claim).mockResolvedValueOnce(claim);
  vi.mocked(recordNoticeReceipt).mockResolvedValueOnce({ ...claim, state: 'sent' });
  vi.mocked(findScheduledSlackReceipt).mockResolvedValueOnce(receiptTs).mockResolvedValueOnce(null);

  const response = await trigger();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ checked: 2, confirmed: 1, failed: 0 });
  expect(listDueNoticeReceipts).toHaveBeenCalledExactlyOnceWith(2);
  expect(claimNoticeReceiptCheck).toHaveBeenNthCalledWith(1, { cohortId: 42, week: 52 });
  expect(recordNoticeReceipt).toHaveBeenCalledExactlyOnceWith(
    { cohortId: 42, week: 52 },
    4,
    claim.delivery_ref,
    receiptTs,
  );
  expect(claimNoticeReceiptCheck).toHaveBeenNthCalledWith(2, { cohortId: 42, noticeId: standalone });
});

it('leaves the reservation unchanged and stops the current batch on Slack rate limiting', async () => {
  vi.mocked(listDueNoticeReceipts).mockResolvedValueOnce(due);
  vi.mocked(claimNoticeReceiptCheck).mockResolvedValueOnce(claim);
  vi.mocked(findScheduledSlackReceipt).mockRejectedValueOnce(new SlackBotError('rate_limited', 90));
  const response = await trigger();
  expect(response.status).toBe(503);
  expect(response.headers.get('Retry-After')).toBe('90');
  expect(await response.json()).toEqual({ checked: 1, confirmed: 0, failed: 1 });
  expect(claimNoticeReceiptCheck).toHaveBeenCalledTimes(1);
  expect(recordNoticeReceipt).not.toHaveBeenCalled();
});
