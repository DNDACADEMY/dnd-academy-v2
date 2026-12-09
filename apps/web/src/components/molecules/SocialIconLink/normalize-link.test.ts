import { normalizeSocialLink } from './normalize-link';

it.each([
  ['www.linkedin.com/in/example', 'linkedin', 'https://www.linkedin.com/in/example'],
  [',/github.com/example', 'github', 'https://github.com/example'],
  ['hello@example.com', 'email', 'mailto:hello@example.com'],
  ['https://example.com/blog', 'blog', 'https://example.com/blog'],
])('normalizes %s to an external destination', (link, type, expected) => {
  expect(normalizeSocialLink(link, type)).toBe(expected);
});

it.each(['Instagram', '/admin', 'javascript:alert(1)', 'https://example.com@other.example'])(
  'omits %s from external links',
  (link) => {
    expect(normalizeSocialLink(link, 'instagram')).toBeUndefined();
  },
);
