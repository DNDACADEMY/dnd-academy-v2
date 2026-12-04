import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SlackAdmissionsPanel } from './slack-admissions-panel';

it('uses the channel combobox for testing and saving a recruitment summary', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        connection: 'ready',
        rules: [{ rule: 'summary', channelId: 'COLD', enabled: false, sendAt: '18:10' }],
        channels: [
          { id: 'CNEW', name: '모집-공지', isPrivate: true },
          { id: 'COTHER', name: '일반', isPrivate: false },
        ],
        deliveries: [],
      }),
    )
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  try {
    const view = render(<SlackAdmissionsPanel />);
    const picker = await screen.findByRole('combobox', { name: '발송 채널' });
    expect(screen.getByRole('button', { name: '테스트 발송' })).toBeDisabled();
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: '#모집' } });
    expect(screen.queryByRole('option', { name: '#일반' })).not.toBeInTheDocument();
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(picker, { key: 'Enter' });
    expect(picker).toHaveValue('#모집-공지');
    fireEvent.click(screen.getByRole('button', { name: '테스트 발송' }));
    expect(await screen.findByText('선택한 Slack 채널에 테스트 메시지를 보냈습니다.')).toBeVisible();
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ action: 'test', channelId: 'CNEW' });

    fireEvent.change(screen.getByLabelText('발송 시각 (KST)'), { target: { value: '16:30' } });
    fireEvent.click(screen.getByLabelText('알림 사용'));
    fireEvent.click(screen.getByRole('button', { name: '설정 저장' }));
    expect(await screen.findByText('알림 설정을 저장했습니다.')).toBeVisible();
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({
      action: 'save',
      rule: 'summary',
      channelId: 'CNEW',
      enabled: true,
      sendAt: '16:30',
    });
    await waitFor(() => {
      const unload = new Event('beforeunload', { cancelable: true });
      expect(window.dispatchEvent(unload)).toBe(true);
    });
    view.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});
