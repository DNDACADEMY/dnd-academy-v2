afterEach(() => {
  vi.unstubAllEnvs();
});

it('publishes static routes and existing content IDs, including project zero', async () => {
  vi.stubEnv('DND_CMS_CONTENT', '');
  vi.stubEnv('NEXT_PUBLIC_ORIGIN', 'https://dnd.academy');
  vi.resetModules();

  const { default: sitemap } = await import('./sitemap');
  const entries = await sitemap();
  const urls = entries.map(({ url }) => url);

  expect(entries.every(({ lastModified }) => lastModified === undefined)).toBe(true);
  expect(urls).not.toEqual(expect.arrayContaining([expect.stringContaining('/admin')]));
  expect(urls).not.toEqual(expect.arrayContaining([expect.stringContaining('/submit-content')]));

  expect(urls).toEqual(
    expect.arrayContaining([
      'https://dnd.academy/projects',
      'https://dnd.academy/projects/0',
      'https://dnd.academy/organizers',
      'https://dnd.academy/organizers/2',
    ]),
  );
});

it('emits unique canonical URLs and uses the latest valid publication timestamp', async () => {
  vi.stubEnv('DND_CMS_CONTENT', 'enabled');
  vi.stubEnv('NEXT_PUBLIC_ORIGIN', 'https://dnd.academy');
  vi.resetModules();
  vi.doMock('@/lib/cms/catalog-read-repository', () => ({
    readPublishedSitemapEntries: async () => ({
      home: 'invalid',
      projectList: null,
      organizerList: '2026-12-02T13:00:00+09:00',
      reviewList: null,
      projects: [
        { id: 0, lastModified: 'invalid' },
        { id: 0, lastModified: '2026-12-02T13:00:00+09:00' },
        { id: 0, lastModified: '2026-12-02T03:00:00Z' },
        { id: -1 },
        { id: 2147483648 },
        { id: '/admin' },
      ],
      organizers: [{ id: 0 }],
    }),
  }));

  try {
    const { default: sitemap } = await import('./sitemap');

    expect(await sitemap()).toEqual([
      { url: 'https://dnd.academy/' },
      { url: 'https://dnd.academy/projects' },
      { url: 'https://dnd.academy/organizers', lastModified: '2026-12-02T04:00:00.000Z' },
      { url: 'https://dnd.academy/dnd/about' },
      { url: 'https://dnd.academy/dnd/culture' },
      { url: 'https://dnd.academy/reviews' },
      { url: 'https://dnd.academy/organizers/0' },
      { url: 'https://dnd.academy/projects/0', lastModified: '2026-12-02T04:00:00.000Z' },
    ]);
  } finally {
    vi.doUnmock('@/lib/cms/catalog-read-repository');
  }
});
