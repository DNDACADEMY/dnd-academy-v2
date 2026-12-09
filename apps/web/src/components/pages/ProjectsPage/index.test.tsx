import { render, screen } from '@testing-library/react';

import ProjectsRoutePage from '@/app/projects/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn<() => void>() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/apis/project', () => ({
  getProjectList: vi.fn<() => Promise<{ projects: []; counts: Record<string, number> }>>().mockResolvedValue({
    projects: [],
    counts: { '15기': 4 },
  }),
}));

it('renders exactly one primary h1 page heading on the /projects route', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  render(await ProjectsRoutePage({}));

  const headings = screen.getAllByRole('heading', { level: 1 });
  expect(headings).toHaveLength(1);
  expect(headings[0]).toHaveTextContent('프로젝트');

  vi.unstubAllGlobals();
});
