import { act, fireEvent, render, screen } from '@testing-library/react';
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
  const latest = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(counts(1))
    .mockResolvedValueOnce(counts(2))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const request = vi.fn<typeof fetch>((url, init) => {
    if (String(url).includes('/analytics?')) return Promise.resolve(Response.json({ status: 'unconfigured' }));
    if (String(url).includes('day=')) return Promise.resolve(Response.json([]));
    return latest(url, init);
  });
  vi.stubGlobal('fetch', request);
  try {
    const { unmount } = render(<ApplicationCountPanel cohorts={[{ id: 42, ordinal: 16 }]} current={16} />);
    await act(async () => {});
    expect(screen.getByText('6건')).toBeVisible();
    expect(screen.queryByText('React Native')).not.toBeInTheDocument();
    expect(screen.queryByText('Flutter')).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(latest).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(105_000));
    expect(screen.getByText('7건')).toBeVisible();
    expect(latest).toHaveBeenNthCalledWith(2, '/api/admin/admissions/counts?cohort=16', {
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

it('shows stored hourly history for a selected Korean date with no backfill controls', async () => {
  const hourAt = '2026-11-30T15:00:00Z';
  const summary = {
    hourAt,
    tracks: {
      designer: { count: 2, readAt: hourAt },
      backend: { count: 0, readAt: hourAt },
      frontend: { count: 0, readAt: hourAt },
    },
  };
  const request = vi.fn<typeof fetch>((url) => {
    if (String(url).includes('/analytics?')) {
      return Promise.resolve(
        Response.json({
          status: 'available',
          startDate: '2026-11-16',
          endDate: '2026-12-01',
          sessions: 120,
          formClickRate: 0.125,
          forms: { designer: 8, developer: 9 },
          sources: [{ source: 'instagram', sessions: 80 }],
          partial: false,
        }),
      );
    }
    if (String(url).includes('day=2026-12-01'))
      return Promise.resolve(
        Response.json([
          { hourAt, origin: 'backfill', designer: 2, positions: { backend: 0, android: 0 }, unclassified: 0 },
        ]),
      );
    if (String(url).includes('day=')) return Promise.resolve(Response.json([]));
    return Promise.resolve(Response.json(summary));
  });
  vi.stubGlobal('fetch', request);
  try {
    render(<ApplicationCountPanel cohorts={[{ id: 42, ordinal: 16 }]} current={16} />);
    expect(await screen.findByText('시트 복원')).toBeVisible();
    expect(await screen.findByText('12.5%')).toBeVisible();
    expect(screen.getByText('instagram')).toBeVisible();
    expect(screen.getByRole('rowheader', { name: '00:00' })).toBeVisible();
    expect(screen.queryByText('과거 집계 채우기')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('조회 날짜 (KST)'), { target: { value: '2026-11-30' } });
    expect(await screen.findByText('이 날짜에 저장된 기록이 없습니다.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/api/admin/admissions/counts?cohort=16&day=2026-11-30', {
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
