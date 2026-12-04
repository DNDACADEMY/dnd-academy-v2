import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { findScheduledSlackReceipt, scheduleSlackMessage } from './slack-bot';

vi.mock('server-only', () => ({}));

const channel = 'CTEST123';
const receipt = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';
const due = 1796358660000;
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
  vi.stubEnv('SLACK_BOT_TOKEN', 'test-token');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('places the receipt in a plain-text block and avoids Slack scheduled metadata', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, scheduled_message_id: 'slack-reservation' }));
  await expect(scheduleSlackMessage(channel, 'notice <@someone>', due / 1000, receipt)).resolves.toBe(
    'slack-reservation',
  );
  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  expect(body).toMatchObject({
    channel,
    post_at: due / 1000,
    blocks: [{ block_id: receipt, text: { type: 'plain_text', text: 'notice <@someone>' } }],
  });
  expect(body).not.toHaveProperty('metadata');
});

it('matches only the same bot and receipt in the delivery time window, including a later page', async () => {
  fetcher
    .mockResolvedValueOnce(Response.json({ ok: true, bot_id: 'BOT_DND' }))
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        messages: [
          { type: 'message', ts: '1796358663.123456', bot_id: 'OTHER', blocks: [{ block_id: receipt }] },
          { type: 'message', ts: '1796358659.999999', bot_id: 'BOT_DND', blocks: [{ block_id: receipt }] },
          {
            type: 'message',
            ts: '1796358662.123456',
            bot_id: 'BOT_DND',
            blocks: [{ block_id: 'another-reservation' }],
          },
        ],
        response_metadata: { next_cursor: 'next' },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        messages: [{ type: 'message', ts: '1796358661.018919', bot_id: 'BOT_DND', blocks: [{ block_id: receipt }] }],
      }),
    );
  await expect(findScheduledSlackReceipt(channel, due, receipt, due + 9000)).resolves.toBe('1796358661.018919');
  expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('channel')).toBe(channel);
  expect(new URL(String(fetcher.mock.calls[2][0])).searchParams.get('cursor')).toBe('next');
});

it('keeps an absent message unconfirmed and propagates service rate limits', async () => {
  fetcher
    .mockResolvedValueOnce(Response.json({ ok: true, bot_id: 'BOT_DND' }))
    .mockResolvedValueOnce(Response.json({ ok: true, messages: [] }))
    .mockResolvedValueOnce(Response.json({ ok: true, bot_id: 'BOT_DND' }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }));
  await expect(findScheduledSlackReceipt(channel, due, receipt, due + 9000)).resolves.toBeNull();
  await expect(findScheduledSlackReceipt(channel, due, receipt, due + 9000)).rejects.toMatchObject({ retryAfter: 90 });
});
