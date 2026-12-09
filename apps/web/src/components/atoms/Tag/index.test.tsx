import { createEvent, fireEvent, render, screen } from '@testing-library/react';

import Tag from '.';

it('passes filter selection, exposes aria-pressed, and does not block horizontal touchmove scrolling', () => {
  const onClick = vi.fn<() => void>();
  const { rerender } = render(<Tag onClick={onClick} title="개발" isActive={false} count={2} size="small" />);

  const btn = screen.getByRole('button', { name: /개발/ });
  expect(btn).toHaveAttribute('aria-pressed', 'false');

  const touchMove = createEvent.touchMove(btn);
  fireEvent(btn, touchMove);
  expect(touchMove.defaultPrevented).toBe(false);

  fireEvent.click(btn);
  expect(onClick).toHaveBeenCalledOnce();

  rerender(<Tag onClick={onClick} title="개발" isActive count={2} size="small" />);
  expect(btn).toHaveAttribute('aria-pressed', 'true');
});
