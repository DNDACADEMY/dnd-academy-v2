import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WeeklyNotice, WeeklyNoticeWorkspace } from '@/lib/cms/weekly-slack-notices-contract';

import WeeklyNoticesPanel from './weekly-notices-panel';

const workspace: WeeklyNoticeWorkspace = {
  cohorts: [{ id: 16, ordinal: 16 }],
  notices: [],
  periods: [
    { week: 1, starts_on: '2026-12-21', ends_on: '2026-12-27' },
    { week: 2, starts_on: '2026-12-28', ends_on: '2027-01-03' },
  ],
  channels: [
    { id: 'CTEST', name: 'dnd-bot-테스트', isPrivate: true },
    { id: 'CGENERAL', name: '일반', isPrivate: false },
  ],
};
const draft: WeeklyNotice = {
  cohort_id: 16,
  week: 1,
  channel_id: 'CTEST',
  title: '킥오프',
  body: '준비물\n노트북',
  revision: 1,
  state: 'draft',
  slack_ts: null,
  sent_at: null,
  scheduled_at: null,
  slack_scheduled_id: null,
};

function openEditor(notices: WeeklyNotice[] = []) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...workspace, notices }));
  vi.stubGlobal('fetch', fetcher);
  render(<WeeklyNoticesPanel cohortId={16} />);
  return fetcher;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('WeeklyNoticesPanel', () => {
  it('keeps the input and preview in sync and schedules the saved revision', async () => {
    const fetcher = openEditor();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const channel = await screen.findByRole('combobox', { name: '발송 채널' });
    fireEvent.focus(channel);
    fireEvent.change(channel, { target: { value: '#dnd-bot' } });
    expect(screen.queryByRole('option', { name: '#일반' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /^#dnd-bot-테스트.*비공개/ })).toBeVisible();
    fireEvent.keyDown(channel, { key: 'ArrowDown' });
    expect(channel).toHaveAttribute('aria-activedescendant');
    expect(fireEvent.keyDown(channel, { key: 'Enter' })).toBe(false);
    expect(channel).toHaveValue('#dnd-bot-테스트');
    fireEvent.change(screen.getByRole('textbox', { name: '제목' }), { target: { value: draft.title } });
    fireEvent.change(screen.getByRole('textbox', { name: /^본문/ }), { target: { value: draft.body } });

    const preview = within(screen.getByRole('region', { name: 'Slack 메시지 미리보기' }));
    expect(preview.getByText('킥오프')).toBeVisible();
    expect(preview.getByText('#dnd-bot-테스트')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Slack에 발송' })).toBeDisabled();
    expect(screen.queryByLabelText('발송 날짜·시간 (KST)')).not.toBeInTheDocument();

    fetcher.mockResolvedValueOnce(Response.json({ notice: draft }));
    fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));
    expect(await screen.findByText('초안을 저장했습니다.')).toBeVisible();
    expect(JSON.parse(fetcher.mock.calls[1][1]!.body as string)).toMatchObject({
      action: 'save',
      revision: 0,
      channelId: 'CTEST',
    });

    fireEvent.click(screen.getByRole('radio', { name: '예약 발송' }));
    const scheduledAt = Date.now() + 24 * 60 * 60 * 1000;
    const scheduledLocal = new Date(scheduledAt + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
    fireEvent.change(screen.getByLabelText('발송 날짜·시간 (KST)'), { target: { value: scheduledLocal } });
    fetcher.mockResolvedValueOnce(
      Response.json({
        notice: { ...draft, state: 'scheduled', scheduled_at: new Date(scheduledAt).toISOString() },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '발송 예약' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('#dnd-bot-테스트'));
    expect(await within(screen.getByRole('article')).findByText(/^예약됨 · /)).toBeVisible();
    expect(JSON.parse(fetcher.mock.calls[2][1]!.body as string)).toMatchObject({
      action: 'schedule',
      revision: 1,
      scheduledLocal,
    });
    expect(screen.getByRole('button', { name: '예약 취소' })).toBeEnabled();
  });

  it('preserves unsaved changes when navigation is declined', async () => {
    const fetcher = openEditor([draft]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const title = await screen.findByRole('textbox', { name: '제목' });
    fireEvent.change(title, { target: { value: '수정 중인 제목' } });
    const firstWeek = screen.getByRole('button', { name: /^1주차/ });
    fireEvent.click(screen.getByRole('button', { name: /^2주차/ }));
    expect(firstWeek).toHaveAttribute('aria-current', 'true');
    expect(title).toHaveValue('수정 중인 제목');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('shows week dates and statuses and reuses only the latest channel from a sent notice', async () => {
    const fetcher = openEditor([
      { ...draft, state: 'sent' },
      { ...draft, week: 2, channel_id: 'CGENERAL' },
    ]);
    const nav = within(await screen.findByRole('navigation', { name: '주차별 공지 현황' }));
    expect(nav.getByRole('button', { name: /1주차.*발송 완료.*12.21/ })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(nav.getByRole('button', { name: /^2주차/ }));
    expect(screen.getByRole('combobox', { name: '발송 채널' })).toHaveValue('#일반');
    fireEvent.change(screen.getByRole('combobox', { name: '다른 주차' }), { target: { value: '3' } });
    expect(screen.getByRole('combobox', { name: '발송 채널' })).toHaveValue('#dnd-bot-테스트');
    expect(screen.getByText('이전 주차에 발송한 채널')).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
