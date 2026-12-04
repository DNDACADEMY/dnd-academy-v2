import { fireEvent, render, screen, within } from '@testing-library/react';

import { CohortRegistration } from './cohort-registration';

const { refresh, replace } = vi.hoisted(() => ({
  refresh: vi.fn<() => void>(),
  replace: vi.fn<(href: string, options?: { scroll?: boolean }) => void>(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, replace }) }));

it('lets the operator retry the cohort list without repeating registration', async () => {
  const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 42 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json([{ id: 42, ordinal: 17 }]));
  vi.stubGlobal('fetch', request);
  try {
    render(<CohortRegistration returnHref="/admin?section=cohorts&tab=activity&cohortNumber=16" />);
    const modal = within(screen.getByRole('dialog', { name: '새 기수 등록' }));
    fireEvent.change(modal.getByLabelText('기수 번호'), { target: { value: '17' } });
    fireEvent.click(modal.getByRole('button', { name: '기수 등록' }));
    expect(await modal.findByRole('status')).toHaveTextContent('저장 완료 · 목록 갱신 실패');
    expect(modal.getByRole('button', { name: '기수 등록' })).toBeDisabled();

    fireEvent.click(modal.getByRole('button', { name: '다시 조회' }));
    expect(await modal.findByRole('link', { name: /17기 일정으로 이동/ })).toHaveAttribute(
      'href',
      '/admin?section=cohorts&tab=settings&cohortNumber=17',
    );
    expect(request.mock.calls.map(([url, options]) => [url, options?.method ?? 'GET'])).toEqual([
      ['/api/admin/admissions', 'POST'],
      ['/api/admin/admissions?scope=cohorts', 'GET'],
      ['/api/admin/admissions?scope=cohorts', 'GET'],
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  }
});
