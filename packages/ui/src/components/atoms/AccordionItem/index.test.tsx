import { render, screen } from '@testing-library/react';

import AccordionItem from '.';

it('exposes aria-expanded state and links header button to region panel', () => {
  const { rerender } = render(
    <AccordionItem title="참가 비용이 있나요?" currentIndex={0} activeIndex={undefined} onClick={() => {}}>
      무료입니다.
    </AccordionItem>,
  );

  const trigger = screen.getByRole('button', { name: '참가 비용이 있나요?' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');

  rerender(
    <AccordionItem title="참가 비용이 있나요?" currentIndex={0} activeIndex={0} onClick={() => {}}>
      무료입니다.
    </AccordionItem>,
  );

  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const region = screen.getByRole('region', { name: '참가 비용이 있나요?' });
  expect(region).toHaveTextContent('무료입니다.');
  expect(trigger).toHaveAttribute('aria-controls', region.id);
});
