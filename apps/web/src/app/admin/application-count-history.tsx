'use client';

import { useEffect, useState } from 'react';

import {
  type ApplicationCountHistoryRow,
  type DeveloperPosition,
  developerPositions,
} from '@/lib/cms/application-count-contract';

import styles from './application-count-panel.module.scss';
import adminStyles from './styles.module.scss';

const kstDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const kstTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hourCycle: 'h23', timeStyle: 'short' });
const number = new Intl.NumberFormat('ko-KR');
const positionOrder = Object.keys(developerPositions) as DeveloperPosition[];
const value = (count: number | null | undefined) => (count == null ? '—' : number.format(count));

export function ApplicationCountHistory({
  ordinal,
  latestHour,
  refresh,
}: {
  ordinal: number;
  latestHour: string;
  refresh: number;
}) {
  const latestDay = kstDay.format(new Date(latestHour));
  const [chosen, setChosen] = useState('');
  const day = chosen || latestDay;
  const [state, setState] = useState<{ day: string; rows?: ApplicationCountHistoryRow[]; error?: string }>();
  const data = state?.day === day ? state : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = new URLSearchParams({ cohort: String(ordinal), day });
        const response = await fetch('/api/admin/admissions/counts?' + query, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok)
          throw Error(response.status === 403 ? '모집 담당 권한이 필요합니다.' : '시간별 기록을 불러오지 못했습니다.');
        const rows: ApplicationCountHistoryRow[] = await response.json();
        if (!controller.signal.aborted) setState({ day, rows });
      } catch (error) {
        if (!controller.signal.aborted) setState({ day, error: (error as Error).message });
      }
    }
    void load();
    return () => controller.abort();
  }, [ordinal, day, latestHour, refresh]);

  const columns = positionOrder.filter((position) =>
    data?.rows?.some(({ positions }) => positions[position] !== undefined),
  );

  return (
    <section className={styles.history} aria-labelledby="application-history-heading">
      <div className={styles.heading}>
        <h3 id="application-history-heading">시간별 누적 접수</h3>
        <label>
          조회 날짜 (KST)
          <input type="date" value={day} max={latestDay} onChange={(event) => setChosen(event.target.value)} />
        </label>
      </div>
      {!data && <p role="status">기록을 불러오는 중입니다.</p>}
      {data?.error && (
        <p className={adminStyles.error} role="alert">
          {data.error}
        </p>
      )}
      {data?.rows?.length === 0 && <p>이 날짜에 저장된 기록이 없습니다.</p>}
      {data?.rows && data.rows.length > 0 && (
        <div className={styles.historyScroll}>
          <table>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">누적 합계</th>
                <th scope="col">디자이너</th>
                {columns.map((key) => (
                  <th scope="col" key={key}>
                    {developerPositions[key]}
                  </th>
                ))}
                <th scope="col">출처</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => {
                const total = Object.values(row.positions).reduce(
                  (sum, count) => sum + count,
                  (row.designer ?? 0) + (row.unclassified ?? 0),
                );
                const partial = row.designer === null || row.unclassified === null;
                return (
                  <tr key={row.hourAt}>
                    <th scope="row">
                      <time dateTime={row.hourAt}>{kstTime.format(new Date(row.hourAt))}</time>
                    </th>
                    <td>
                      {value(total)}
                      {partial && ' (부분)'}
                    </td>
                    <td>{value(row.designer)}</td>
                    {columns.map((key) => (
                      <td key={key}>{value(row.positions[key])}</td>
                    ))}
                    <td>{row.origin === 'backfill' ? '시트 복원' : '정각 집계'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
