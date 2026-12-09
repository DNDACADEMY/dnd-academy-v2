import { render, screen } from '@testing-library/react';

import ProjectsPage from '.';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn<() => void>() }),
  useSearchParams: () => new URLSearchParams(),
}));

it('renders a primary h1 page heading above cohort filter tags', () => {
  render(<ProjectsPage projects={[]} counts={{ '15기': 4 }} />);

  expect(screen.getByRole('heading', { level: 1, name: '프로젝트' })).toBeInTheDocument();
});
