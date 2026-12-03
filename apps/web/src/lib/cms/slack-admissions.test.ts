import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { deliverSlackAdmissionAlerts } from './slack-admissions';
import { slackAdmissionRequest } from './slack-admissions-contract';
import { listSlackChannels } from './slack-bot';
import { rpc } from './supabase';

vi.mock('./supabase', () => ({ rpc: vi.fn<typeof rpc>() }));

const request = vi.fn<typeof fetch>();
const db = vi.mocked(rpc);
const fixtureChannel = { id: 'CTEST123', name: 'slack-test', is_private: true };
const baseDelivery = {
  id: 1,
  attemptId: 'attempt',
  kind: 'summary',
  channelId: fixtureChannel.id,
  eventAt: '2030-01-02T00:00:00+09:00',
  snapshotHour: '2030-01-02T18:00:00+09:00',
  cohort: 16,
  startsToday: false,
  snapshot: {
    designer_count: 4,
    backend_count: 7,
    frontend_count: 0,
    android_count: null,
    ios_count: null,
    react_native_count: null,
    flutter_count: null,
    unclassified_count: 1,
  },
  baseline: {
    designer_count: 3,
    backend_count: 5,
    frontend_count: 0,
    android_count: null,
    ios_count: null,
    react_native_count: null,
    flutter_count: null,
    unclassified_count: 1,
  },
};

beforeEach(() => {
  db.mockReset();
  request.mockReset();
  vi.stubEnv('SLACK_BOT_TOKEN', 'in-memory-fixture');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_BRANCH_URL', 'dnd-preview.vercel.app');
  vi.stubEnv('VERCEL_URL', 'dnd-immutable-deployment.vercel.app');
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('reads both channel pages and skips Slack Connect channels', async () => {
  request
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        channels: [fixtureChannel, { id: 'CEXTERNAL', name: 'shared', is_ext_shared: true }],
        response_metadata: { next_cursor: 'next' },
      }),
    )
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [{ id: 'CSECOND', name: 'another' }] }));

  await expect(listSlackChannels()).resolves.toEqual([
    { id: 'CSECOND', name: 'another', isPrivate: false },
    { id: fixtureChannel.id, name: fixtureChannel.name, isPrivate: true },
  ]);
  const nextPage = new URL(String(request.mock.calls[1][0]));
  expect(nextPage.searchParams.get('cursor')).toBe('next');
  expect(nextPage.searchParams.get('types')).toBe('public_channel,private_channel');
  expect(nextPage.searchParams.get('exclude_archived')).toBe('true');
});

it('posts the saved snapshot summary through the bot and records the message timestamp', async () => {
  db.mockResolvedValueOnce(null).mockResolvedValueOnce(baseDelivery).mockResolvedValue(null);
  request
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockResolvedValueOnce(Response.json({ ok: true, ts: '1234.5' }));

  await deliverSlackAdmissionAlerts();
  const message = JSON.parse(String(request.mock.calls[1][1]?.body));
  expect(message).toMatchObject({ channel: fixtureChannel.id, unfurl_links: false });
  expect(message.blocks[0]).toEqual({
    type: 'header',
    text: { type: 'plain_text', text: '📊 모집 현황 요약 · DND 16기', emoji: true },
  });
  expect(message.blocks[1]).toEqual({
    type: 'section',
    fields: [
      { type: 'mrkdwn', text: '*전체 누적*\n12건' },
      { type: 'mrkdwn', text: '*오늘 순증*\n+3건' },
    ],
  });
  expect(message.blocks.at(-1)).toMatchObject({
    type: 'context',
    elements: [{ text: expect.stringContaining('관리자에서 접수 현황 보기') }],
  });
  expect(message.text).toContain('전체 누적 12건');
  expect(message.text).toContain('오늘 순증 +3건');
  expect(message.text).toContain('프론트엔드 0건');
  expect(message.text).not.toContain('React Native');
  expect(message.text).toContain('https://dnd-preview.vercel.app/admin?section=admissions&tab=counts');
  expect(db).toHaveBeenCalledWith('finish_slack_admissions_alert', {
    delivery_id: 1,
    selected_attempt: 'attempt',
    outcome: 'sent',
    message_ts: '1234.5',
    failure_code: null,
  });
});

it('shows the delayed hour and the last successful snapshot in KST', async () => {
  db.mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...baseDelivery, kind: 'delayed' })
    .mockResolvedValue(null);
  request
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockResolvedValueOnce(Response.json({ ok: true, ts: '1234.5' }));

  await deliverSlackAdmissionAlerts();

  const message = JSON.parse(String(request.mock.calls[1][1]?.body));
  expect(message.blocks[0].text.text).toBe('⚠️ 접수 집계 지연 · DND 16기');
  expect(message.blocks[2].fields.map(({ text }: { text: string }) => text)).toEqual([
    expect.stringMatching(/^\*지연된 정각\*\n.*00:00 KST$/),
    expect.stringMatching(/^\*마지막 정상 집계\*\n.*18:00 KST$/),
  ]);
  expect(message.text).toContain('지연된 정각');
  expect(message.text).toContain('마지막 정상 집계');
});

it('skips a recovery delivery claimed from a database running the previous migration', async () => {
  db.mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...baseDelivery, kind: 'recovered' })
    .mockResolvedValue(null);

  await deliverSlackAdmissionAlerts();

  expect(request).not.toHaveBeenCalled();
  expect(db).toHaveBeenCalledWith('finish_slack_admissions_alert', {
    delivery_id: 1,
    selected_attempt: 'attempt',
    outcome: 'failed',
    message_ts: null,
    failure_code: 'notification_retired',
  });
});

it('records an uncertain send without issuing another post and defers explicit rate limits', async () => {
  db.mockResolvedValueOnce(null).mockResolvedValueOnce(baseDelivery).mockResolvedValue(null);
  request
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockRejectedValueOnce(new Error('local simulated timeout'));
  await deliverSlackAdmissionAlerts();
  expect(request).toHaveBeenCalledTimes(2);
  expect(db).toHaveBeenCalledWith('finish_slack_admissions_alert', expect.objectContaining({ outcome: 'unknown' }));

  db.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(baseDelivery).mockResolvedValue(null);
  request
    .mockReset()
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }));
  await deliverSlackAdmissionAlerts();
  expect(db).toHaveBeenLastCalledWith(
    'finish_slack_admissions_alert',
    expect.objectContaining({
      outcome: 'pending',
      retry_seconds: 90,
    }),
  );
});

it('checks channel membership again before sending to an already saved destination', async () => {
  db.mockResolvedValueOnce(null).mockResolvedValueOnce(baseDelivery).mockResolvedValue(null);
  request.mockResolvedValueOnce(Response.json({ ok: true, channels: [] }));
  await deliverSlackAdmissionAlerts();
  expect(request).toHaveBeenCalledTimes(1);
  expect(db).toHaveBeenCalledWith(
    'finish_slack_admissions_alert',
    expect.objectContaining({
      outcome: 'failed',
      failure_code: 'channel_unavailable',
    }),
  );
});

it('accepts the test request and both save variants with only summary carrying a time', () => {
  const selected = { channelId: fixtureChannel.id };
  expect(slackAdmissionRequest.parse({ ...selected, action: 'test' })).toEqual({ ...selected, action: 'test' });
  const save = { ...selected, action: 'save', enabled: true };
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'summary', sendAt: '00:00' }).success).toBe(true);
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'health', sendAt: null }).success).toBe(true);
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'health', sendAt: '12:10' }).success).toBe(false);
});
