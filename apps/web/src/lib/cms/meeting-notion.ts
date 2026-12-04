import 'server-only';
import { z } from 'zod';

const dateProperty = '회의 날짜';
const titleProperty = 'Name';
const notionPage = z.object({
  url: z.url({ protocol: /^https$/, hostname: /^(?:www\.notion\.so|app\.notion\.com)$/ }),
});

export function notionMeetingsConfigured() {
  return Boolean(
    process.env.DND_MEETING_NOTION_TOKEN && z.uuid().safeParse(process.env.DND_MEETING_NOTION_DATA_SOURCE_ID).success,
  );
}

async function notion(path: string, input?: object) {
  const response = await fetch(`https://api.notion.com/v1/${path}`, {
    method: input ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${process.env.DND_MEETING_NOTION_TOKEN}`,
      'Notion-Version': '2025-09-03',
      'Content-Type': 'application/json',
    },
    body: input ? JSON.stringify(input) : undefined,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Notion meeting request failed');
  return (await response.json()) as unknown;
}

export async function checkMeetingNotion() {
  const schema = z.object({
    properties: z.object({
      [titleProperty]: z.object({ type: z.literal('title') }),
      [dateProperty]: z.object({ type: z.literal('date') }),
    }),
  });
  return schema.safeParse(await notion(`data_sources/${process.env.DND_MEETING_NOTION_DATA_SOURCE_ID}`)).success;
}

export async function createMeetingMinutes(day: string) {
  const source = process.env.DND_MEETING_NOTION_DATA_SOURCE_ID;
  const title = `${day.replaceAll('-', '.')} 정기 회의`;
  const results = z
    .object({
      results: z.array(
        notionPage.extend({
          properties: z.object({
            [titleProperty]: z.object({ title: z.array(z.object({ plain_text: z.string() })) }),
          }),
        }),
      ),
      has_more: z.boolean(),
    })
    .parse(
      await notion(`data_sources/${source}/query`, {
        filter: { property: dateProperty, date: { equals: day } },
        page_size: 100,
      }),
    );
  const normalize = (value: string) => value.replace(/\s/g, '');
  const matches = results.results.filter(
    ({ properties }) =>
      normalize(properties[titleProperty].title.map(({ plain_text }) => plain_text).join('')) === normalize(title),
  );
  if (results.has_more || matches.length > 1) throw new Error('Ambiguous Notion meeting');
  if (matches[0]) return matches[0].url;

  const text = (content: string) => [{ type: 'text', text: { content } }];
  const minutes = await notion('pages', {
    parent: { type: 'data_source_id', data_source_id: source },
    properties: {
      [titleProperty]: { type: 'title', title: text(title) },
      [dateProperty]: { type: 'date', date: { start: day } },
    },
    children: ['안건', '결정 사항', '할 일'].map((content) => ({
      object: 'block',
      type: 'heading_2',
      heading_2: { rich_text: text(content) },
    })),
  });
  return notionPage.parse(minutes).url;
}
