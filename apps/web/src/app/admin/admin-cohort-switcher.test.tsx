import { fireEvent, render, screen } from '@testing-library/react';
import { useRouter } from 'next/navigation';

import { AdminCohortSwitcher, NormalizeAdminUrl } from './admin-cohort-switcher';
import { useUnsavedChanges } from './use-unsaved-changes';

const push = vi.hoisted(() => vi.fn<ReturnType<typeof useRouter>['push']>());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

it('switches only the URL and respects an unsaved editor', () => {
  const active = { id: 42, ordinal: 16 };
  function Fixture() {
    useUnsavedChanges(true);
    return (
      <AdminCohortSwitcher
        cohorts={[active, { id: 16, ordinal: 15 }]}
        active={active}
        selected={active}
        destinations={{ 16: '/admin?section=cohorts&cohortNumber=16', 15: '/admin?section=cohorts&cohortNumber=15' }}
      />
    );
  }
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    render(<Fixture />);
    const picker = screen.getByRole('combobox', { name: '조회 기수' });
    expect(screen.getByRole('option', { name: '16기 · 홈페이지 노출 중' })).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: '15' } });
    expect(push).not.toHaveBeenCalled();
    expect(picker).toHaveValue('16');
    fireEvent.change(picker, { target: { value: '15' } });
    expect(push).toHaveBeenCalledExactlyOnceWith('/admin?section=cohorts&cohortNumber=15');
  } finally {
    confirm.mockRestore();
  }
});

it('keeps the original fragment when replacing a legacy bookmark', () => {
  window.history.replaceState(null, '', '/admin?section=cohorts&cohort=42#announcements');
  render(<NormalizeAdminUrl href="/admin?section=cohorts&cohortNumber=16" />);
  expect(window.location.search + window.location.hash).toBe('?section=cohorts&cohortNumber=16#announcements');
  window.history.replaceState(null, '', '/');
});
