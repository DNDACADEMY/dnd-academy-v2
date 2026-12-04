import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import RegularMeetingsPanel from './regular-meetings-panel';

afterEach(() => vi.unstubAllGlobals());

it('saves the chosen channel and designated Slack member with the Tuesday morning schedule', async () => {
  const settings = { enabled: true, approver_id: 'UAPPROVER', channel_id: 'CTEST' };
  const request = vi.fn<typeof fetch>();
  request.mockResolvedValueOnce(
    Response.json({
      settings: null,
      configured: true,
      meetings: [],
      channels: [{ id: 'CTEST', name: 'dnd-bot-테스트', isPrivate: true }],
    }),
  );
  request.mockResolvedValueOnce(Response.json({ settings }));
  vi.stubGlobal('fetch', request);

  render(<RegularMeetingsPanel />);
  expect(screen.getByText(/화요일 오전 9시/)).toBeInTheDocument();
  const member = await screen.findByRole('textbox', { name: '확인 담당자 Slack 멤버 ID' });
  fireEvent.change(member, { target: { value: 'UAPPROVER' } });
  const channel = screen.getByRole('combobox', { name: '발송 채널' });
  fireEvent.focus(channel);
  fireEvent.change(channel, { target: { value: 'dnd-bot' } });
  fireEvent.click(screen.getByRole('option', { name: /dnd-bot-테스트/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '정기회의 자동화 사용' }));
  fireEvent.click(screen.getByRole('button', { name: '설정 저장' }));

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('설정을 저장했습니다.'));
  expect(request).toHaveBeenLastCalledWith(
    '/api/admin/regular-meetings',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify(settings),
    }),
  );
});
