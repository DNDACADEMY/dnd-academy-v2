import type { DeveloperPosition } from './application-count-contract';

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const sheetsEpoch = Date.UTC(1899, 11, 30);

export type TimedApplication = { timestamp: number; position: DeveloperPosition | null };
export type ApplicationHistory = {
  designer: number[];
  developer: TimedApplication[];
  configuredPositions: DeveloperPosition[];
};

export function readResponseTimestamp(value: unknown, timeZone: string) {
  if (typeof value === 'string') return Temporal.Instant.from(value.trim()).epochMilliseconds;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error('Invalid response timestamp');
  const wallClock = Temporal.Instant.fromEpochMilliseconds(sheetsEpoch + Math.round(value * dayMs))
    .toZonedDateTimeISO('UTC')
    .toPlainDateTime();
  return wallClock.toZonedDateTime(timeZone, { disambiguation: 'reject' }).epochMilliseconds;
}

export function buildHourlyHistory(history: ApplicationHistory, startsAt: string, cutoff: string) {
  const start = Date.parse(startsAt);
  const end = Date.parse(cutoff);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('Invalid recruitment window');
  const designer = history.designer.filter((t) => t >= start && t <= end).toSorted((a, b) => a - b);
  const developer = history.developer
    .filter(({ timestamp }) => timestamp >= start && timestamp <= end)
    .toSorted((a, b) => a.timestamp - b.timestamp);
  const positions: Partial<Record<DeveloperPosition, number>> = {};
  for (const position of history.configuredPositions) positions[position] = 0;
  let designers = 0;
  let developers = 0;
  let unclassified = 0;
  const rows = [];
  for (let t = Math.ceil(start / hourMs) * hourMs; t <= end; t += hourMs) {
    while (designers < designer.length && designer[designers] <= t) designers++;
    while (developers < developer.length && developer[developers].timestamp <= t) {
      const position = developer[developers++].position;
      if (position) positions[position] = (positions[position] ?? 0) + 1;
      else unclassified++;
    }
    rows.push({ hourAt: new Date(t).toISOString(), designer: designers, positions: { ...positions }, unclassified });
  }
  return rows;
}
