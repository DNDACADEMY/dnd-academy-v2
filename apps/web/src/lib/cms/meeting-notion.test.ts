import { createMeetingMinutes } from './meeting-notion';

const source = 'b4efc7ac-1ebb-4e84-a4a0-ce33878e5d09';
const url = 'https://www.notion.so/test-meeting';
const day = '2026-12-09';
const fetchNotion = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchNotion.mockReset();
  vi.stubGlobal('fetch', fetchNotion);
  vi.stubEnv('DND_MEETING_NOTION_TOKEN', 'mock-notion-token');
  vi.stubEnv('DND_MEETING_NOTION_DATA_SOURCE_ID', source);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function result(title: string) {
  return { url, properties: { Name: { title: [{ plain_text: title }] } } };
}

it('reuses an existing regular meeting for that date regardless of spaces in the title', async () => {
  fetchNotion.mockResolvedValueOnce(
    Response.json({
      results: [result('2026.12.09 외부회의'), result('2026. 12. 09 정기회의')],
      has_more: false,
    }),
  );

  expect(await createMeetingMinutes(day)).toBe(url);
  expect(fetchNotion).toHaveBeenCalledOnce();
  expect(fetchNotion).toHaveBeenCalledWith(
    `https://api.notion.com/v1/data_sources/${source}/query`,
    expect.objectContaining({
      body: JSON.stringify({ filter: { property: '회의 날짜', date: { equals: day } }, page_size: 100 }),
    }),
  );
});

it('creates the dated agenda draft in the configured meeting data source', async () => {
  fetchNotion.mockResolvedValueOnce(Response.json({ results: [], has_more: false }));
  fetchNotion.mockResolvedValueOnce(Response.json({ url }));

  expect(await createMeetingMinutes(day)).toBe(url);
  expect(fetchNotion.mock.calls[1][0]).toBe('https://api.notion.com/v1/pages');
  expect(JSON.parse(fetchNotion.mock.calls[1][1]?.body as string)).toMatchObject({
    parent: { type: 'data_source_id', data_source_id: source },
    properties: {
      Name: { title: [{ text: { content: '2026.12.09 정기 회의' } }] },
      '회의 날짜': { date: { start: day } },
    },
    children: ['안건', '결정 사항', '할 일'].map((content) => ({
      type: 'heading_2',
      heading_2: { rich_text: [{ text: { content } }] },
    })),
  });
});

it('does not create another page when the existing regular meeting is ambiguous', async () => {
  fetchNotion.mockResolvedValueOnce(
    Response.json({
      results: [result('2026.12.09 정기 회의'), result('2026.12.09 정기회의')],
      has_more: false,
    }),
  );

  await expect(createMeetingMinutes(day)).rejects.toThrow('Ambiguous Notion meeting');
  expect(fetchNotion).toHaveBeenCalledOnce();
});
