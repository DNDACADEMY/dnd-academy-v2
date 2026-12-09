import { render, screen } from '@testing-library/react';

import CulturePage from '.';

it('renders Code of Conduct heading and corrected Korean guidance copy', () => {
  render(<CulturePage />);

  expect(screen.getByRole('heading', { name: 'Code of Conduct' })).toBeInTheDocument();
  expect(screen.queryByText('Code of Conductor')).not.toBeInTheDocument();
  expect(screen.getByText(/알려주십시오\./)).toBeInTheDocument();
  expect(screen.getByText(/논의를 거쳐 참가자를 위험으로부터 보호하고/)).toBeInTheDocument();
});
