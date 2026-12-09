import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { deliverSlackAdmissionAlert } from './slack-admissions';
import { slackAdmissionRequest } from './slack-admissions-contract';
import { claimSlackAdmissionsDelivery, finishSlackAdmissionsAlert } from './slack-admissions-repository';
import { listSlackChannels } from './slack-bot';

vi.mock('./slack-admissions-repository', () => ({
  claimSlackAdmissionsDelivery: vi.fn<typeof claimSlackAdmissionsDelivery>(),
  finishSlackAdmissionsAlert: vi.fn<typeof finishSlackAdmissionsAlert>(),
}));

const request = vi.fn<typeof fetch>();
const claim = vi.mocked(claimSlackAdmissionsDelivery);
const finish = vi.mocked(finishSlackAdmissionsAlert);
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
    android_count: 2,
    ios_count: 3,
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
  claim.mockReset();
  finish.mockReset();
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

it('모든 채널 페이지를 조회하고 Slack Connect 채널은 제외한다', async () => {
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

it('저장된 스냅샷 요약을 봇으로 게시하고 메시지 타임스탬프를 기록한다', async () => {
  claim.mockResolvedValueOnce(baseDelivery);
  request
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockResolvedValueOnce(Response.json({ ok: true, ts: '1234.5' }));

  await deliverSlackAdmissionAlert(1);
  const message = JSON.parse(String(request.mock.calls[1][1]?.body));
  expect(message).toMatchObject({ channel: fixtureChannel.id, unfurl_links: false });
  expect(message.blocks[0]).toEqual({
    type: 'header',
    text: { type: 'plain_text', text: '📊 모집 현황 요약 · DND 16기', emoji: true },
  });
  expect(message.blocks[1]).toEqual({
    type: 'section',
    fields: [
      { type: 'mrkdwn', text: '*전체 누적*\n17건' },
      { type: 'mrkdwn', text: '*오늘 순증*\n+8건' },
    ],
  });
  expect(message.blocks.at(-1)).toMatchObject({
    type: 'context',
    elements: [{ text: expect.stringContaining('관리자에서 접수 현황 보기') }],
  });
  expect(message.text).toContain('전체 누적 17건');
  expect(message.text).toContain('오늘 순증 +8건');
  expect(message.text).toContain('프론트엔드 · 모바일 5건');
  expect(message.text).toContain('프론트엔드 0건 · Android 2건 · iOS 3건');
  expect(message.text).not.toContain('React Native');
  expect(message.text).toContain('https://dnd-preview.vercel.app/admin?section=admissions&tab=counts');
  expect(finish).toHaveBeenCalledWith({
    deliveryId: 1,
    attemptId: 'attempt',
    outcome: 'sent',
    messageTs: '1234.5',
    failureCode: null,
  });
});

it('중복 요청이 발송을 선점하지 못하면 Slack을 호출하지 않는다', async () => {
  claim.mockResolvedValueOnce(null);

  await deliverSlackAdmissionAlert(1);

  expect(request).not.toHaveBeenCalled();
  expect(claim).toHaveBeenCalledExactlyOnceWith(1);
  expect(finish).not.toHaveBeenCalled();
});

it('불확실한 발송은 재게시하지 않고 기록하며 명시적 레이트 리밋은 지연 재시도한다', async () => {
  claim.mockResolvedValueOnce(baseDelivery);
  request
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockRejectedValueOnce(new Error('local simulated timeout'));
  await deliverSlackAdmissionAlert(1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'unknown' }));

  claim.mockReset().mockResolvedValueOnce(baseDelivery);
  finish.mockReset();
  request
    .mockReset()
    .mockResolvedValueOnce(Response.json({ ok: true, channels: [fixtureChannel] }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }));
  await deliverSlackAdmissionAlert(1);
  expect(finish).toHaveBeenLastCalledWith(
    expect.objectContaining({
      outcome: 'pending',
      retrySeconds: 90,
    }),
  );
});

it('이미 저장된 채널로 발송하기 전에도 채널 멤버십을 다시 확인한다', async () => {
  claim.mockResolvedValueOnce(baseDelivery);
  request.mockResolvedValueOnce(Response.json({ ok: true, channels: [] }));
  await deliverSlackAdmissionAlert(1);
  expect(request).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: 'failed',
      failureCode: 'channel_unavailable',
    }),
  );
});

it('테스트 및 요약 설정은 허용하고 폐기된 알림 설정은 거부한다', () => {
  const selected = { channelId: fixtureChannel.id };
  expect(slackAdmissionRequest.parse({ ...selected, action: 'test' })).toEqual({ ...selected, action: 'test' });
  const save = { ...selected, action: 'save', enabled: true };
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'summary', sendAt: '00:00' }).success).toBe(true);
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'health', sendAt: null }).success).toBe(false);
  expect(slackAdmissionRequest.safeParse({ ...save, rule: 'health', sendAt: '12:10' }).success).toBe(false);
});
