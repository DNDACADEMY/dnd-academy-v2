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
    const path = String(url);
    if (path.includes('/analytics?')) return Promise.resolve(Response.json({ status: 'unconfigured' }));
    if (/[?&](day|through)=/.test(path)) return Promise.resolve(Response.json([]));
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

it('shows a daily chart first and loads the hourly graph and detailed table for a Korean date', async () => {
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const hourAt = '2026-12-01T07:00:00Z';
  const previous = '2026-11-29T14:00:00Z';
  const summary = {
    hourAt,
    tracks: {
      designer: { count: 2, readAt: hourAt },
      backend: { count: 1, readAt: hourAt },
      frontend: { count: 0, readAt: hourAt },
    },
  };
  const records = [
    { hourAt, origin: 'backfill', designer: 2, positions: { backend: 1, android: 0 }, unclassified: 0 },
    { hourAt: '2026-12-01T05:00:00Z', origin: 'scheduled', designer: null, positions: { backend: 0 }, unclassified: 0 },
  ];
  const request = vi.fn<typeof fetch>((url) => {
    const path = String(url);
    if (path.includes('/analytics?')) {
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
    if (path.includes('through='))
      return Promise.resolve(
        Response.json([
          records[0],
          { hourAt: previous, origin: 'scheduled', designer: 1, positions: { backend: 0 }, unclassified: 0 },
        ]),
      );
    if (path.includes('day=2026-12-01')) return Promise.resolve(Response.json(records));
    if (path.includes('day=')) return Promise.resolve(Response.json([]));
    return Promise.resolve(Response.json(summary));
  });
  vi.stubGlobal('fetch', request);
  try {
    render(<ApplicationCountPanel cohorts={[{ id: 42, ordinal: 16 }]} current={16} />);
    expect(await screen.findByRole('figure', { name: '일별 누적 접수' })).toBeVisible();
    expect(await screen.findByText('12.5%')).toBeVisible();
    expect(screen.getByText('instagram')).toBeVisible();
    const designer = screen.getByRole('button', { name: '디자이너' });
    const backend = screen.getByRole('button', { name: '백엔드' });
    expect(designer).toHaveAttribute('aria-pressed', 'true');
    expect(backend).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /11\. 30\., 디자이너 집계 없음, 백엔드 집계 없음/ })).toBeVisible();
    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(request.mock.calls.some(([url]) => String(url).includes('&day='))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '시간별' }));
    expect(await screen.findByRole('figure', { name: '시간별 누적 접수' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(screen.getByRole('button', { name: /14:00, .*백엔드 0건.*전체 부분 집계/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /17:00/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '디자이너' }));
    expect(screen.getByRole('button', { name: '디자이너' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /14:00, 백엔드 0건/ })).toBeVisible();

    const details = screen.getByText('상세 기록').closest('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(await screen.findByRole('table', { name: '시간별 상세 기록' })).toBeVisible();
    expect(screen.getByRole('rowheader', { name: '16:00' })).toBeVisible();
    expect(screen.getByText('시트 복원')).toBeVisible();
    expect(screen.queryByText('과거 집계 채우기')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('조회 날짜 (KST)'), { target: { value: '2026-11-30' } });
    expect(await screen.findByText('이 날짜에 저장된 기록이 없습니다.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/api/admin/admissions/counts?cohort=16&day=2026-11-30', {
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
  } finally {
    canvas.mockRestore();
    vi.unstubAllGlobals();
  }
});
