import { fireEvent, render, screen } from '@testing-library/react';

import TopNavigationMenu from '.';

vi.mock('next/navigation', () => ({
  usePathname: () => '/projects',
}));

it('reveals DND sub-navigation on keyboard focus and hides it on Escape', () => {
  render(<TopNavigationMenu />);

  expect(screen.queryByRole('link', { name: '문화' })).not.toBeInTheDocument();

  const dndLink = screen.getByRole('link', { name: 'DND' });
  fireEvent.focus(dndLink);

  const cultureLink = screen.getByRole('link', { name: '문화' });
  expect(screen.getByRole('link', { name: '소개' })).toHaveAttribute('href', '/dnd/about');
  expect(cultureLink).toHaveAttribute('href', '/dnd/culture');

  cultureLink.focus();
  fireEvent.keyDown(cultureLink, { key: 'Escape' });
  expect(screen.queryByRole('link', { name: '문화' })).not.toBeInTheDocument();
  expect(document.activeElement).toBe(dndLink);
});
