import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  findScheduledSlackReceipt,
  listSlackChannels,
  listSlackMeetingMembers,
  readSlackMeetingMember,
  resetSlackBotCache,
  scheduleSlackMessage,
} from './slack-bot';

vi.mock('server-only', () => ({}));

const channel = 'CTEST123';
const receipt = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';
const due = 1796358660000;
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  resetSlackBotCache();
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
  vi.stubEnv('SLACK_BOT_TOKEN', 'test-token');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reads later member pages and exposes only active internal people and their name fields', async () => {
  fetcher
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        members: [
          { id: 'USLACKBOT', name: 'slackbot' },
          { id: 'UBOT', is_app_user: true, name: 'bot' },
          { id: 'UGONE', deleted: true, name: 'old' },
          { id: 'UOTHER', is_stranger: true, name: 'external' },
        ],
        response_metadata: { next_cursor: 'later' },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        members: [
          {
            id: 'UAPPROVER',
            name: 'seongho',
            profile: { display_name: '[개발]김성호', real_name: '김성호', email: 'test@example.com' },
          },
        ],
      }),
    );

  await expect(listSlackMeetingMembers()).resolves.toEqual([
    { id: 'UAPPROVER', name: '[개발]김성호', handle: 'seongho', realName: '김성호' },
  ]);
  expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('cursor')).toBe('later');
});

it('rejects a deactivated Slack member when validating a new approver', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, user: { id: 'UGONE', deleted: true, name: 'old' } }));
  await expect(readSlackMeetingMember('UGONE')).resolves.toBeNull();
});

it('places the receipt in an escaped mrkdwn block while preserving user and channel mentions', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, scheduled_message_id: 'slack-reservation' }));
  await expect(
    scheduleSlackMessage(
      channel,
      '@channel *notice* <@U07L723NNSC> <!here> <!everyone> <@someone> test@channel.com',
      due / 1000,
      receipt,
    ),
  ).resolves.toBe('slack-reservation');
  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  expect(body).toMatchObject({
    channel,
    post_at: due / 1000,
    blocks: [
      {
        block_id: receipt,
        text: {
          type: 'mrkdwn',
          text: '<!channel> *notice* <@U07L723NNSC> <!here> &lt;!everyone&gt; &lt;@someone&gt; test@channel.com',
        },
      },
    ],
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

it('caches channel and member lists within TTL and coalesces concurrent calls', async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({
      ok: true,
      channels: [{ id: 'CJZ1XPDPX', name: '_공지게시판', is_private: false }],
    }),
  );

  const [first, second] = await Promise.all([listSlackChannels({ cached: true }), listSlackChannels({ cached: true })]);
  const third = await listSlackChannels({ cached: true });

  expect(first).toEqual([{ id: 'CJZ1XPDPX', name: '_공지게시판', isPrivate: false }]);
  expect(second).toEqual(first);
  expect(third).toEqual(first);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
