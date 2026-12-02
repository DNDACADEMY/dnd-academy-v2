/* @vitest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { OrganizerApplicationPanel } from './organizer-application-panel';

afterEach(() => vi.unstubAllGlobals());

it('renders the stored roster in KST and clears it when permission is revoked', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        configured: true,
        syncedAt: '2026-12-02T04:01:00Z',
        successfulSlot: '2026-12-02T04:00:00Z',
        attemptedSlot: '2026-12-02T04:00:00Z',
        attemptedAt: '2026-12-02T04:01:00Z',
        total: 1,
        positions: [{ position: '디자인', count: 1 }],
        rows: [{ row: 2, name: '가상 지원자', position: '디자인', submittedAt: '2026-12-02T03:34:00Z' }],
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetcher);

  render(<OrganizerApplicationPanel />);
  expect(await screen.findByText('가상 지원자')).toBeVisible();
  expect(screen.getByText(/12:34.*KST/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '다시 조회' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('모집 담당 권한이 필요합니다.');
  expect(screen.queryByText('가상 지원자')).not.toBeInTheDocument();
});
