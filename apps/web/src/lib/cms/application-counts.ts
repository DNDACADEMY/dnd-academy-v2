import 'server-only';
import { z } from 'zod';

import { type ApplicationCounts, type DeveloperPosition, developerPositions } from './application-count-contract';
import { normalizedSheetText, readSheetColumns, sheetSource } from './sheets';

const baseSource = sheetSource.extend({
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
function hasTimestamp(value: unknown) {
  return (typeof value === 'number' && value > 0) || (typeof value === 'string' && value.trim().length > 0);
}

export function countDeveloperRows(
  timestamps: unknown[][],
  positions: unknown[][],
  mapping: DeveloperSource['positionValues'],
): NonNullable<ApplicationCounts['development']> {
  const configured = new Map(Object.entries(mapping).map(([label, role]) => [normalizedSheetText(label), role]));
  const counts: Partial<Record<DeveloperPosition, number>> = {};
  for (const role of configured.values()) counts[role] = 0;
  let unclassified = 0;
  timestamps.forEach(([timestamp], index) => {
    if (!hasTimestamp(timestamp)) return;
    const role = configured.get(normalizedSheetText(positions[index]?.[0]));
    if (role) counts[role] = (counts[role] ?? 0) + 1;
    else unclassified += 1;
  });
  return { positions: counts, unclassified };
}

async function readDesigner(source: SheetSource) {
  const [timestamps] = await readSheetColumns(source, [source.timestampHeader]);
  return { count: timestamps.filter(([value]) => hasTimestamp(value)).length, readAt: new Date().toISOString() };
}

async function readDeveloper(source: DeveloperSource) {
  const [timestamps, positions] = await readSheetColumns(source, [source.timestampHeader, source.positionHeader]);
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
