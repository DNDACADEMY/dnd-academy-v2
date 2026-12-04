import {
  applicationTracks,
  type ApplicationCounts,
  type ApplicationCountHistoryRow,
} from '@/lib/cms/application-count-contract';

export const kstDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const kstDateLabel = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
const dayMs = 86_400_000;

export function summarizeApplicationCounts(data: ApplicationCounts | undefined) {
  const available = Object.values(data?.tracks ?? {}).filter((result) => typeof result === 'object');
  const unclassified = data?.development?.unclassified ?? 0;
  return {
    available,
    total: available.length ? available.reduce((sum, item) => sum + item.count, unclassified) : null,
    complete: available.length === Object.keys(applicationTracks).length,
  };
}

export function dailyApplicationPoints(rows: ApplicationCountHistoryRow[], day: string, maxDays = 31) {
  if (!rows.length) return [];
  const last = Date.parse(day + 'T00:00:00+09:00');
  const byDay = new Map(rows.map((row) => [kstDay.format(new Date(row.hourAt)), row]));
  const first = Math.max(Date.parse([...byDay.keys()].sort()[0] + 'T00:00:00+09:00'), last - (maxDays - 1) * dayMs);
  return Array.from({ length: Math.round((last - first) / dayMs) + 1 }, (_, index) => {
    const at = first + index * dayMs;
    const key = kstDay.format(at);
    return { key, label: kstDateLabel.format(at), row: byDay.get(key) };
  });
}
