import 'server-only';
import { JWT } from 'google-auth-library';
import { z } from 'zod';

export const sheetSource = z.object({
  spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  tab: z.string().trim().min(1).max(100),
});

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

export function normalizedSheetText(value: unknown) {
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
  const matches = headers.flatMap((header, index) =>
    normalizedSheetText(header) === normalizedSheetText(label) ? [index] : [],
  );
  if (matches.length !== 1) throw new Error('Missing or ambiguous sheet header');
  return matches[0];
}

export async function readSheetColumns(source: { spreadsheetId: string; tab: string }, labels: string[]) {
  const tab = "'" + source.tab.replaceAll("'", "''") + "'";
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + source.spreadsheetId + '/values';
  const header = await client().request<Values>({
    url: url + '/' + encodeURIComponent(tab + '!1:1'),
    timeout: 8000,
  });
  const columns = header.data.values?.[0] ?? [];
  const indexes = labels.map((label) => columnIndex(columns, label));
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
  return data.valueRanges.map(({ values }) => values ?? []);
}
