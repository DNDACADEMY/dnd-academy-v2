import { expect, it } from 'vitest';

import { buildHourlyHistory, readResponseTimestamp } from './application-count-history';

it('interprets a Sheets serial date in the source time zone and refuses an ambiguous local time', () => {
  const serial = (wallTime: number) => (wallTime - Date.UTC(1899, 11, 30)) / 86_400_000;
  const time = serial(Date.UTC(2026, 10, 16, 14, 0, 0));
  expect(new Date(readResponseTimestamp(time, 'Asia/Seoul')).toISOString()).toBe('2026-11-16T05:00:00.000Z');
  expect(new Date(readResponseTimestamp(time, 'America/Los_Angeles')).toISOString()).toBe('2026-11-16T22:00:00.000Z');
  expect(() => readResponseTimestamp(serial(Date.UTC(2026, 10, 1, 1, 30)), 'America/Los_Angeles')).toThrow(RangeError);
});

it('counts the exact boundary, preserves zero hours, excludes before opening, and leaves future slots empty', () => {
  const at = (time: string) => Date.parse('2026-11-16T' + time + '+09:00');
  const rows = buildHourlyHistory(
    {
      designer: [at('03:00:01'), at('00:29:59'), at('02:00:00')],
      developer: [
        { timestamp: at('02:45:00'), position: null },
        { timestamp: at('02:00:01'), position: 'ios' },
        { timestamp: at('02:00:00'), position: 'backend' },
      ],
      configuredPositions: ['backend', 'ios'],
    },
    '2026-11-16T00:30:00+09:00',
    '2026-11-16T03:00:00+09:00',
  );
  expect(rows).toEqual([
    { hourAt: '2026-11-15T16:00:00.000Z', designer: 0, positions: { backend: 0, ios: 0 }, unclassified: 0 },
    { hourAt: '2026-11-15T17:00:00.000Z', designer: 1, positions: { backend: 1, ios: 0 }, unclassified: 0 },
    { hourAt: '2026-11-15T18:00:00.000Z', designer: 1, positions: { backend: 1, ios: 1 }, unclassified: 1 },
  ]);
});
