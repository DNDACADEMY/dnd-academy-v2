import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { StandaloneNotice, StandaloneNoticeWorkspace } from '@/lib/cms/weekly-slack-notices-contract';

import StandaloneNoticesPanel from './standalone-notices-panel';

const workspace: StandaloneNoticeWorkspace = {
  cohort: { id: 42, ordinal: 16 },
  channels: [{ id: 'CTEST', name: 'dnd-bot-테스트', isPrivate: true }],
  notices: [],
};
const id = 'df0fec61-037c-4cc8-bdcc-4093ef23b2df';
const draft: StandaloneNotice = {
  id,
  cohort_id: 42,
  channel_id: 'CTEST',
  title: 'OT 안내',
  body: '준비물 안내',
  revision: 1,
  state: 'draft',
  scheduled_at: null,
  slack_scheduled_id: null,
  slack_ts: null,
  sent_at: null,
  created_at: '2026-12-04T04:00:00Z',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('creates a new draft from empty history and reserves it by ID without a week', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace));
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(id);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<StandaloneNoticesPanel cohortId={42} />);

  fireEvent.click(await screen.findByRole('button', { name: '새 별도 공지' }));
  const channel = screen.getByRole('combobox', { name: '발송 채널' });
  fireEvent.focus(channel);
  fireEvent.change(channel, { target: { value: 'dnd-bot' } });
  fireEvent.click(screen.getByRole('option', { name: /dnd-bot-테스트/ }));
  fireEvent.change(screen.getByRole('textbox', { name: '제목' }), { target: { value: draft.title } });
  fireEvent.change(screen.getByRole('textbox', { name: /^본문/ }), { target: { value: draft.body } });
  expect(screen.getByRole('heading', { name: '16기 별도 공지' })).toBeVisible();
  expect(screen.queryByRole('combobox', { name: /주차/ })).not.toBeInTheDocument();
  fetcher.mockResolvedValueOnce(Response.json({ notice: draft }));
  fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));
  expect(await screen.findByText('초안을 저장했습니다.')).toBeVisible();
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
    action: 'save',
    noticeId: id,
    cohortId: 42,
    revision: 0,
    channelId: 'CTEST',
    title: draft.title,
    body: draft.body,
  });

  fireEvent.click(screen.getByRole('radio', { name: '예약 발송' }));
  const scheduledAt = Date.now() + 86_400_000;
  const scheduledLocal = new Date(scheduledAt + 9 * 3_600_000).toISOString().slice(0, 16);
  fireEvent.change(screen.getByLabelText('발송 날짜·시간 (KST)'), { target: { value: scheduledLocal } });
  fetcher.mockResolvedValueOnce(
    Response.json({
      notice: { ...draft, revision: 3, state: 'scheduled', scheduled_at: new Date(scheduledAt).toISOString() },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '발송 예약' }));
  expect(await within(screen.getByRole('article')).findByText(/^예약됨 · /)).toBeVisible();
  expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({
    action: 'schedule',
    noticeId: id,
    cohortId: 42,
    revision: 1,
    scheduledLocal,
  });
});

it('shows sent and links the message only after an actual delivery receipt arrives', async () => {
  const due = new Date(Date.now() - 60_000).toISOString();
  const reservation: StandaloneNotice = {
    ...draft,
    state: 'scheduled',
    scheduled_at: due,
    delivery_ref: id,
    slack_scheduled_id: 'reservation',
  };
  let finish!: (response: Response) => void;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ...workspace, notices: [reservation] }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  vi.stubGlobal('fetch', fetcher);
  render(<StandaloneNoticesPanel cohortId={42} />);
  const editor = within(await screen.findByRole('article'));
  expect(editor.getByRole('status')).toHaveTextContent('예약 시각 경과 (Slack 확인)');
  expect(editor.queryByRole('link', { name: /Slack 메시지 보기/ })).not.toBeInTheDocument();
  await waitFor(() => {
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/admin/standalone-notices/delivery',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ cohortId: 42, noticeId: id }),
      }),
    );
  });

  finish(
    Response.json({
      notice: {
        ...reservation,
        state: 'sent',
        revision: 4,
        scheduled_at: null,
        sent_at: due,
        slack_ts: '1796361600.605489',
      },
    }),
  );
  expect(await editor.findByRole('link', { name: /Slack 메시지 보기/ })).toHaveAttribute(
    'href',
    'https://slack.com/archives/CTEST/p1796361600605489',
  );
  expect(within(screen.getByRole('navigation', { name: '별도 공지 내역' })).getByRole('button')).toHaveTextContent(
    '발송 완료',
  );
});
