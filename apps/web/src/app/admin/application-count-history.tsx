'use client';

import { useEffect, useState } from 'react';

import {
  type ApplicationCountHistoryRow,
  type DeveloperPosition,
  developerPositions,
} from '@/lib/cms/application-count-contract';

import { ApplicationCountChart, type CountChartPoint } from './application-count-chart';
import { dailyApplicationPoints, kstDay } from './application-count-summary';

import styles from './application-count-panel.module.scss';
import adminStyles from './styles.module.scss';

const kstTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hourCycle: 'h23', timeStyle: 'short' });
const number = new Intl.NumberFormat('ko-KR');
const positionOrder = Object.keys(developerPositions) as DeveloperPosition[];
const value = (count: number | null | undefined) => (count == null ? '—' : number.format(count));

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;

type Period = '일별' | '시간별';
type HistoryState = { query: string; rows?: ApplicationCountHistoryRow[]; error?: string };

function useHistory(
  ordinal: number,
  query: string | undefined,
  latestHour: string,
  refresh: number,
  initial?: { query: string; rows: ApplicationCountHistoryRow[] },
) {
  const matchesInitial = refresh === 0 && Boolean(initial && query && initial.query === query);
  const [state, setState] = useState<HistoryState | undefined>(() =>
    matchesInitial && initial ? { query: initial.query, rows: initial.rows } : undefined,
  );
  useEffect(() => {
    if (!query || matchesInitial) return;
    const requestedQuery = query;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/admin/admissions/counts?cohort=${ordinal}&${requestedQuery}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok)
          throw Error(response.status === 403 ? '모집 담당 권한이 필요합니다.' : '접수 기록을 불러오지 못했습니다.');
        const rows: ApplicationCountHistoryRow[] = await response.json();
        if (!controller.signal.aborted) setState({ query: requestedQuery, rows });
      } catch (error) {
        if (!controller.signal.aborted) setState({ query: requestedQuery, error: (error as Error).message });
      }
    }
    void load();
    return () => controller.abort();
  }, [ordinal, query, latestHour, refresh, matchesInitial]);
  if (matchesInitial && initial) return { query: initial.query, rows: initial.rows };
  return state?.query === query ? state : undefined;
}

function chartPoints(
  rows: ApplicationCountHistoryRow[],
  day: string,
  period: Period,
  latestHour: string,
): CountChartPoint[] {
  if (!rows.length) return [];
  const midnight = Date.parse(day + 'T00:00:00+09:00');
  if (period === '시간별') {
    const byHour = new Map(rows.map((row) => [Date.parse(row.hourAt), row]));
    const end = Math.min(midnight + dayMs - hourMs, Date.parse(latestHour));
    return Array.from({ length: Math.floor((end - midnight) / hourMs) + 1 }, (_, index) => {
      const at = midnight + index * hourMs;
      return { key: String(at), label: kstTime.format(at), row: byHour.get(at) };
    });
  }

  return dailyApplicationPoints(rows, day);
}

export function ApplicationCountHistory({
  ordinal,
  latestHour,
  refresh,
  initialDaily,
}: {
  ordinal: number;
  latestHour: string;
  refresh: number;
  initialDaily?: { through: string; rows: ApplicationCountHistoryRow[] };
}) {
  const latestDay = kstDay.format(new Date(latestHour));
  const [chosen, setChosen] = useState('');
  const [period, setPeriod] = useState<Period>('일별');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const day = chosen && chosen <= latestDay ? chosen : latestDay;
  const daily = useHistory(
    ordinal,
    period === '일별' ? 'through=' + day : undefined,
    latestHour,
    refresh,
    initialDaily ? { query: 'through=' + initialDaily.through, rows: initialDaily.rows } : undefined,
  );
  const hourly = useHistory(
    ordinal,
    period === '시간별' || detailsOpen ? 'day=' + day : undefined,
    latestHour,
    refresh,
  );
  const selected = period === '일별' ? daily : hourly;
  const points = selected?.rows ? chartPoints(selected.rows, day, period, latestHour) : [];
  const title = period === '일별' ? '일별 누적 접수' : '시간별 누적 접수';

  return (
    <section className={styles.history} aria-labelledby="application-history-heading">
      <div className={styles.heading}>
        <h3 id="application-history-heading">접수 추이</h3>
        <div className={styles.historyFilters}>
          <div className={adminStyles.segmented} role="group" aria-label="집계 단위">
            {(['일별', '시간별'] as const).map((option) => (
              <button key={option} type="button" aria-pressed={period === option} onClick={() => setPeriod(option)}>
                {option}
              </button>
            ))}
          </div>
          <label>
            조회 날짜 (KST)
            <input type="date" value={day} max={latestDay} onChange={(event) => setChosen(event.target.value)} />
          </label>
        </div>
      </div>
      {period === '일별' && (
        <p className={adminStyles.muted}>선택한 날짜까지 최대 31일, 하루의 마지막 집계를 표시합니다.</p>
      )}
      <HistoryStatus
        state={selected}
        empty={period === '일별' ? '조회 기간에 저장된 기록이 없습니다.' : '이 날짜에 저장된 기록이 없습니다.'}
      />
      <ApplicationCountChart points={points} title={title} />
      <details className={styles.historyDetails} onToggle={(event) => setDetailsOpen(event.currentTarget.open)}>
        <summary>상세 기록</summary>
        {detailsOpen && (
          <>
            <HistoryStatus state={hourly} empty="이 날짜에 저장된 상세 기록이 없습니다." />
            {hourly?.rows && hourly.rows.length > 0 && <HistoryTable rows={hourly.rows} />}
          </>
        )}
      </details>
    </section>
  );
}

function HistoryStatus({ state, empty }: { state?: HistoryState; empty: string }) {
  if (!state) return <p role="status">기록을 불러오는 중입니다.</p>;
  if (state.error)
    return (
      <p className={adminStyles.error} role="alert">
        {state.error}
      </p>
    );
  return state.rows?.length === 0 ? <p>{empty}</p> : null;
}

function HistoryTable({ rows }: { rows: ApplicationCountHistoryRow[] }) {
  const columns = positionOrder.filter((position) => rows.some(({ positions }) => positions[position] !== undefined));
  return (
    <div className={styles.historyScroll}>
      <table aria-label="시간별 상세 기록">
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
          {rows.map((row) => {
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
  );
}
