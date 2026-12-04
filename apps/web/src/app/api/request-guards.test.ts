import { acceptsJsonMutation, acceptsRequestOrigin, hasJsonBody } from './request-guards';

const url = 'https://dnd.ac/api/submissions/test';

it.each([
  ['application/json; charset=utf-8', 'same-origin', 'https://dnd.ac', true, true, true],
  ['application/json', 'cross-site', 'https://dnd.ac', true, false, false],
  ['application/json', 'same-site', 'https://other.dnd.ac', true, true, false],
  ['application/json', undefined, undefined, true, true, true],
  ['text/plain', 'same-origin', 'https://dnd.ac', false, false, true],
])(
  'keeps the JSON and explicit origin policies distinct for %s, %s, %s',
  (type, site, origin, json, mutation, fromExpectedOrigin) => {
    const headers = new Headers({ 'Content-Type': type });
    if (site) headers.set('Sec-Fetch-Site', site);
    if (origin) headers.set('Origin', origin);
    const request = new Request(url, { method: 'POST', headers });
    expect(hasJsonBody(request)).toBe(json);
    expect(acceptsJsonMutation(request)).toBe(mutation);
    expect(acceptsRequestOrigin(request)).toBe(fromExpectedOrigin);
  },
);
