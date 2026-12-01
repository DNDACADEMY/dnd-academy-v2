import 'server-only';
import { JWT } from 'google-auth-library';
import { z } from 'zod';

import { type ApplicationCounts, type DeveloperPosition, developerPositions } from './application-count-contract';
import { type ApplicationHistory, readResponseTimestamp } from './application-count-history';

const baseSource = z.object({
  spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  tab: z.string().trim().min(1).max(100),
  timestampHeader: z.string().trim().min(1).default('타임스탬프'),
});
const developerSource = baseSource.extend({
  positionHeader: z.string().trim().min(1),
  positionValues: z.record(z.string().trim().min(1), z.enum(Object.keys(developerPositions) as DeveloperPosition[])),
});
const sourceConfig = z.record(
  z.string(),
  z.object({
    designer: baseSource.optional(),
    developer: developerSource.optional(),
  }),
);

type SheetSource = z.infer<typeof baseSource>;
type DeveloperSource = z.infer<typeof developerSource>;
type Values = { values?: unknown[][] };

let sheetsClient: JWT | undefined;

function client() {
  const { GOOGLE_CLIENT_EMAIL: email, GOOGLE_PRIVATE_KEY: privateKey } = process.env;
  if (!email || !privateKey) throw new Error('Sheets credentials unavailable');
  return (sheetsClient ??= new JWT({
    email,
    key: privateKey.replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  }));
}

function normalized(value: unknown) {
  return typeof value === 'string' ? value.normalize('NFC').trim() : '';
}

function columnName(index: number) {
  let letters = '';
  for (let column = index + 1; column > 0; column = Math.floor((column - 1) / 26)) {
    letters = String.fromCharCode(65 + ((column - 1) % 26)) + letters;
  }
  return letters;
}

function columnIndex(headers: unknown[], label: string) {
  const matches = headers.flatMap((header, index) => (normalized(header) === normalized(label) ? [index] : []));
  if (matches.length !== 1) throw new Error('Missing or ambiguous sheet header');
  return matches[0];
}

async function readRows(source: SheetSource, positionHeader?: string) {
  const tab = "'" + source.tab.replaceAll("'", "''") + "'";
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + source.spreadsheetId + '/values';
  const header = await client().request<Values>({
    url: url + '/' + encodeURIComponent(tab + '!1:1'),
    timeout: 8000,
  });
  const columns = header.data.values?.[0] ?? [];
  const indexes = [columnIndex(columns, source.timestampHeader)];
  if (positionHeader) indexes.push(columnIndex(columns, positionHeader));
  if (indexes.length !== new Set(indexes).size) throw new Error('Overlapping sheet columns');
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
  for (const index of indexes) {
    const column = columnName(index);
    params.append('ranges', tab + '!' + column + '2:' + column);
  }
  const { data } = await client().request<{ valueRanges?: Values[] }>({
    url: url + ':batchGet?' + params,
    timeout: 8000,
  });
  if (data.valueRanges?.length !== indexes.length) throw new Error('Incomplete sheet values');
  return {
    timestamps: data.valueRanges[0]?.values ?? [],
    positions: data.valueRanges[1]?.values ?? [],
  };
}

function hasTimestamp(value: unknown) {
  return (typeof value === 'number' && value > 0) || (typeof value === 'string' && value.trim().length > 0);
}

export function countDeveloperRows(
  timestamps: unknown[][],
  positions: unknown[][],
  mapping: DeveloperSource['positionValues'],
): NonNullable<ApplicationCounts['development']> {
  const configured = new Map(Object.entries(mapping).map(([label, role]) => [normalized(label), role]));
  const counts: Partial<Record<DeveloperPosition, number>> = {};
  for (const role of configured.values()) counts[role] = 0;
  let unclassified = 0;
  timestamps.forEach(([timestamp], index) => {
    if (!hasTimestamp(timestamp)) return;
    const role = configured.get(normalized(positions[index]?.[0]));
    if (role) counts[role] = (counts[role] ?? 0) + 1;
    else unclassified += 1;
  });
  return { positions: counts, unclassified };
}

async function readDesigner(source: SheetSource) {
  const { timestamps } = await readRows(source);
  return { count: timestamps.filter(([value]) => hasTimestamp(value)).length, readAt: new Date().toISOString() };
}

async function readDeveloper(source: DeveloperSource) {
  const { timestamps, positions } = await readRows(source, source.positionHeader);
  return { ...countDeveloperRows(timestamps, positions, source.positionValues), readAt: new Date().toISOString() };
}

function configuredSources(cohort: number) {
  const configuration = sourceConfig.parse(JSON.parse(process.env.DND_APPLICATION_COUNT_SOURCES ?? '{}'));
  return configuration[String(cohort)];
}

export async function collectApplicationCounts(cohort: number) {
  const sources = configuredSources(cohort);
  if (!sources?.designer && !sources?.developer) return null;
  const [designer, developer] = await Promise.allSettled([
    sources.designer ? readDesigner(sources.designer) : null,
    sources.developer ? readDeveloper(sources.developer) : null,
  ]);
  const observation = {
    designer: designer.status === 'fulfilled' ? designer.value : null,
    developer: developer.status === 'fulfilled' ? developer.value : null,
  };
  if (!observation.designer && !observation.developer) throw new Error('No sheet could be counted');
  return observation;
}

async function readTimeZone(source: SheetSource) {
  const { data } = await client().request<{ properties?: { timeZone?: string } }>({
    url: 'https://sheets.googleapis.com/v4/spreadsheets/' + source.spreadsheetId + '?fields=properties(timeZone)',
    timeout: 8000,
  });
  if (!data.properties?.timeZone) throw new Error('Sheet time zone unavailable');
  return data.properties.timeZone;
}

export async function collectApplicationHistory(cohort: number): Promise<ApplicationHistory | null> {
  const sources = configuredSources(cohort);
  if (!sources?.designer || !sources.developer) return null;
  const [designer, developer, designerZone, developerZone] = await Promise.all([
    readRows(sources.designer),
    readRows(sources.developer, sources.developer.positionHeader),
    readTimeZone(sources.designer),
    readTimeZone(sources.developer),
  ]);
  const mapping = new Map(
    Object.entries(sources.developer.positionValues).map(([label, role]) => [normalized(label), role]),
  );
  return {
    designer: designer.timestamps.flatMap(([timestamp]) =>
      hasTimestamp(timestamp) ? [readResponseTimestamp(timestamp, designerZone)] : [],
    ),
    developer: developer.timestamps.flatMap(([timestamp], index) =>
      hasTimestamp(timestamp)
        ? [
            {
              timestamp: readResponseTimestamp(timestamp, developerZone),
              position: mapping.get(normalized(developer.positions[index]?.[0])) ?? null,
            },
          ]
        : [],
    ),
    configuredPositions: [...new Set(mapping.values())],
  };
}
