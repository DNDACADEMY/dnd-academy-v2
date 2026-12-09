import { renderToStaticMarkup } from 'react-dom/server';

import CounterCard from '.';

it('renders formatted initial count in server markup before hydration', () => {
  const markup = renderToStaticMarkup(<CounterCard title="누적 지원자 수" count={5120} suffix="명" />);

  expect(markup).toContain('누적 지원자 수');
  expect(markup).toContain('5,120');
});
