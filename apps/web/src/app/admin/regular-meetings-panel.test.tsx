import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import RegularMeetingsPanel from './regular-meetings-panel';

afterEach(() => vi.unstubAllGlobals());

it('saves a changed meeting date without moving the Tuesday confirmation', async () => {
  const settings = {
    revision: 1,
    enabled: true,
    approver_id: 'UAPPROVER',
    channel_id: 'CTEST',
    next_meeting_date: '2026-12-11',
    reminder_channel_id: 'CREMINDERS',
  };
  const request = vi.fn<typeof fetch>();
  request.mockResolvedValueOnce(
    Response.json({
      settings: null,
      configured: true,
      meetings: [],
      channels: [
        { id: 'CTEST', name: 'dnd-bot-테스트', isPrivate: true },
        { id: 'CREMINDERS', name: '회의-알림', isPrivate: true },
      ],
      members: [
        { id: 'UAPPROVER', name: '[개발]김성호', handle: 'seongho', realName: '김성호' },
        { id: 'UOTHER', name: '김성준', handle: 'seongjun', realName: '김성준' },
      ],
    }),
  );
  request.mockResolvedValueOnce(Response.json({ settings }));
  vi.stubGlobal('fetch', request);

  render(<RegularMeetingsPanel />);
  expect(screen.getByText(/화요일 오전 9시/)).toBeInTheDocument();
  expect(screen.getByText(/회의 당일 오전 9시/)).toBeInTheDocument();
  const member = await screen.findByRole('combobox', { name: '확인 담당자' });
  fireEvent.focus(member);
  fireEvent.change(member, { target: { value: '김성호' } });
  expect(screen.queryByRole('option', { name: /김성준/ })).not.toBeInTheDocument();
  fireEvent.keyDown(member, { key: 'ArrowDown' });
  fireEvent.keyDown(member, { key: 'Enter' });
  expect(member).toHaveValue('[개발]김성호');
  const channel = screen.getByRole('combobox', { name: '발송 채널' });
  fireEvent.focus(channel);
  fireEvent.change(channel, { target: { value: 'dnd-bot' } });
  fireEvent.click(screen.getByRole('option', { name: /dnd-bot-테스트/ }));
  const reminder = screen.getByRole('combobox', { name: '당일 리마인더 채널' });
  fireEvent.focus(reminder);
  fireEvent.change(reminder, { target: { value: '회의-알림' } });
  fireEvent.click(screen.getByRole('option', { name: /회의-알림/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '정기회의 자동화 사용' }));
  fireEvent.change(screen.getByLabelText('변경할 회의 날짜'), { target: { value: settings.next_meeting_date } });
  fireEvent.click(screen.getByRole('button', { name: '설정 저장' }));

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('설정을 저장했습니다.'));
  expect(request).toHaveBeenLastCalledWith(
    '/api/admin/regular-meetings',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ ...settings, revision: 0 }),
    }),
  );
});

it('keeps the saved approver and allows disabling when Slack member lookup is unavailable', async () => {
  const settings = { revision: 1, enabled: true, approver_id: 'UAPPROVER', channel_id: 'CTEST' };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        settings,
        configured: true,
        meetings: [],
        members: null,
        channels: [{ id: 'CTEST', name: 'dnd-bot-테스트', isPrivate: true }],
      }),
    )
    .mockResolvedValueOnce(Response.json({ settings: { ...settings, enabled: false } }));
  vi.stubGlobal('fetch', request);

  render(<RegularMeetingsPanel />);
  expect(await screen.findByRole('combobox', { name: '확인 담당자' })).toBeDisabled();
  expect(screen.getByText('기존 확인 담당자가 저장되어 있습니다.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: '정기회의 자동화 사용' }));
  fireEvent.click(screen.getByRole('button', { name: '설정 저장' }));

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('설정을 저장했습니다.'));
  expect(request).toHaveBeenLastCalledWith(
    '/api/admin/regular-meetings',
    expect.objectContaining({ body: JSON.stringify({ ...settings, enabled: false }) }),
  );
});

it('keeps the local form on conflict and lets the user load the saved channel before trying again', async () => {
  const settings = { revision: 1, enabled: true, approver_id: 'UAPPROVER', channel_id: 'COLD' };
  const latest = { ...settings, revision: 2, channel_id: 'CNEW' };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        settings,
        configured: true,
        meetings: [],
        members: [],
        channels: [
          { id: 'COLD', name: '기존', isPrivate: true },
          { id: 'CNEW', name: '변경', isPrivate: true },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ message: '설정이 변경됐습니다.', settings: latest }, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);

  render(<RegularMeetingsPanel />);
  const channel = await screen.findByRole('combobox', { name: '발송 채널' });
  expect(channel).toHaveValue('#기존');
  fireEvent.click(screen.getByRole('checkbox', { name: '정기회의 자동화 사용' }));
  fireEvent.click(screen.getByRole('button', { name: '설정 저장' }));
  const reload = await screen.findByRole('button', { name: '최신 설정 불러오기' });
  expect(channel).toHaveValue('#기존');
  expect(screen.getByRole('button', { name: '설정 저장' })).toBeDisabled();
  fireEvent.click(reload);
  expect(channel).toHaveValue('#변경');
  expect(screen.getByRole('checkbox', { name: '정기회의 자동화 사용' })).toBeChecked();
  expect(screen.getByRole('button', { name: '설정 저장' })).toBeEnabled();
});
