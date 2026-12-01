import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ApplicationCountPanel } from './application-count-panel';

it('reads persisted counts hourly and clears displayed results if permission is revoked', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T00:59:00Z'));
  const readAt = '2026-12-01T00:00:00.000Z';
  const counts = (designer: number) =>
    Response.json({
      hourAt: readAt,
      tracks: { designer: { count: designer, readAt }, backend: { count: 2, readAt }, frontend: { count: 3, readAt } },
      development: { positions: { backend: 2, frontend: 1, ios: 1, android: 1 }, unclassified: 0 },
    });
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(counts(1))
    .mockResolvedValueOnce(counts(2))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', request);
  try {
    const { unmount } = render(<ApplicationCountPanel cohorts={[{ id: 42, ordinal: 16 }]} current={16} />);
    await act(async () => {});
    expect(screen.getByText('6건')).toBeVisible();
    expect(screen.queryByText('React Native')).not.toBeInTheDocument();
    expect(screen.queryByText('Flutter')).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(105_000));
    expect(screen.getByText('7건')).toBeVisible();
    expect(request).toHaveBeenNthCalledWith(2, '/api/admin/admissions/counts?cohort=16', {
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
    expect(screen.getByRole('alert')).toHaveTextContent('모집 담당 권한이 필요합니다.');
    expect(screen.queryByText('7건')).not.toBeInTheDocument();
    unmount();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
