import { render, screen } from '@testing-library/react';

import Button from '.';

it('renders the correct interactive element for actions and navigation', () => {
  render(
    <>
      <Button>저장</Button>
      <Button href="/dnd/about">소개</Button>
    </>,
  );

  expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '소개' })).toHaveAttribute('href', '/dnd/about');
});

it('renders both prefixIcon and suffixIcon when both are passed', () => {
  render(
    <Button prefixIcon={<span data-testid="prefix">P</span>} suffixIcon={<span data-testid="suffix">S</span>}>
      공유
    </Button>,
  );

  expect(screen.getByTestId('prefix')).toBeInTheDocument();
  expect(screen.getByTestId('suffix')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /공유/ })).toBeInTheDocument();
});
