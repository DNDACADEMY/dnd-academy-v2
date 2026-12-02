import { renderToStaticMarkup } from 'react-dom/server';

import FAQSection from '.';

it('renders every answer in the initial HTML with collapsed native disclosure controls', () => {
  const markup = renderToStaticMarkup(
    <FAQSection faqItems={[{ question: '참가 비용이 있나요?', answer: 'DND 활동은 무료입니다.' }]} />,
  );

  expect(markup).toContain('<details name="home-faq"');
  expect(markup).toContain('참가 비용이 있나요?');
  expect(markup).toContain('DND 활동은 무료입니다.');
  expect(markup).not.toContain(' open=');
});
