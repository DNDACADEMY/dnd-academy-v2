import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { RecruitmentControls } from '@/lib/cms/recruitment-contract';

import { RecruitmentControlsPanel } from './recruitment-controls-panel';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

it('saves the selected cohort independently of the homepage and activates only after confirmation', async () => {
  const staged: RecruitmentControls = {
    cohort: 17,
    cohortId: 117,
    version: 1,
    applicationMode: 'auto',
    startsAt: '2027-03-01T00:00:00+09:00',
    endsAt: '2027-03-08T00:00:00+09:00',
    developerUrl: 'https://example.com/developer',
    designerUrl: null,
    notificationUrl: 'https://example.com/notify',
    passboardMode: 'auto',
    announcement: null,
  };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(staged))
    .mockResolvedValueOnce(Response.json({ ...staged, version: 2 }));
  vi.stubGlobal('fetch', request);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<RecruitmentControlsPanel initial={null} cohortId={117} initialActiveCohortId={116} />);

  expect(screen.getByRole('button', { name: '이 기수를 모집에 사용' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/접수 시작/), { target: { value: '2027-03-01T00:00' } });
  fireEvent.change(screen.getByLabelText(/접수 마감/), { target: { value: '2027-03-08T00:00' } });
  fireEvent.change(screen.getByLabelText('개발자 지원 폼'), { target: { value: staged.developerUrl } });
  fireEvent.change(screen.getByLabelText('알림 신청 폼'), { target: { value: staged.notificationUrl } });
  fireEvent.click(screen.getByRole('button', { name: '모집 설정 저장' }));
  expect(await screen.findByText('모집 설정을 저장했습니다.')).toBeVisible();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    action: 'save',
    version: null,
    input: { cohortId: 117, startsAt: staged.startsAt },
  });
  expect(refresh).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: '이 기수를 모집에 사용' }));
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '이 기수를 모집에 사용' }));
  expect(await screen.findByText(/대상 기수를 변경했습니다/)).toBeVisible();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
    action: 'activate',
    cohortId: 117,
    version: 1,
    activeCohortId: 116,
  });
  expect(refresh).toHaveBeenCalledTimes(2);
});
