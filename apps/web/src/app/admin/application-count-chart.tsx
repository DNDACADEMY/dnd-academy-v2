'use client';

import { useState } from 'react';

import {
  type ApplicationCountHistoryRow,
  type DeveloperPosition,
  developerPositions,
} from '@/lib/cms/application-count-contract';

import styles from './application-count-panel.module.scss';

const seriesLabels = { total: '전체', designer: '디자이너', ...developerPositions, unclassified: '개발자 미분류' };
const seriesKeys = Object.keys(seriesLabels) as Series[];
const number = new Intl.NumberFormat('ko-KR');

type Series = 'total' | 'designer' | DeveloperPosition | 'unclassified';
export type CountChartPoint = { key: string; label: string; row?: ApplicationCountHistoryRow };

function countFor(row: ApplicationCountHistoryRow | undefined, series: Series): number | null {
  if (!row) return null;
  if (series === 'designer') return row.designer;
  if (series === 'unclassified') return row.unclassified;
  if (series !== 'total') return row.positions[series] ?? null;
  if (row.designer === null || row.unclassified === null) return null;
  return Object.values(row.positions).reduce((sum, count) => sum + count, row.designer + row.unclassified);
}

export function ApplicationCountChart({ points, title }: { points: CountChartPoint[]; title: string }) {
  const [seriesChoice, setSeriesChoice] = useState<Series>('total');
  const [focused, setFocused] = useState<string>();
  const available = seriesKeys.filter(
    (key) =>
      key === 'total' ||
      points.some(({ row }) => (key === 'unclassified' ? (row?.unclassified ?? 0) > 0 : countFor(row, key) !== null)),
  );
  const series = available.includes(seriesChoice) ? seriesChoice : 'total';
  const values = points.map(({ row }) => countFor(row, series));
  const ceiling = Math.max(4, Math.ceil(Math.max(...values.map((count) => count ?? 0), 0) / 4) * 4);
  const selected = points.find(({ key }) => key === focused) ?? points.findLast(({ row }) => row) ?? points.at(-1);

  return (
    <figure className={styles.chart} aria-label={title}>
      <div className={styles.heading}>
        <figcaption>{title}</figcaption>
        <label>
          직군
          <select value={series} onChange={(event) => setSeriesChoice(event.target.value as Series)}>
            {available.map((key) => (
              <option key={key} value={key}>
                {seriesLabels[key]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={styles.chartFrame}>
        <div className={styles.chartAxis} aria-hidden="true">
          {[4, 3, 2, 1, 0].map((step) => (
            <span key={step}>{number.format((ceiling * step) / 4)}</span>
          ))}
        </div>
        <div className={styles.chartScroll}>
          <div
            className={styles.chartColumns}
            style={{ gridTemplateColumns: `repeat(${points.length}, minmax(30px, 1fr))` }}
          >
            {points.map(({ key, label, row }, index) => {
              const count = values[index];
              const active = selected?.key === key;
              const step = Math.ceil(points.length / 8);
              const last = points.length - 1;
              const showTick = index === 0 || index === last || (index % step === 0 && last - index >= step);
              const absent = row && series === 'total' ? '부분 집계' : '집계 없음';
              return (
                <div key={key} className={styles.chartSlot}>
                  <button
                    type="button"
                    className={styles.chartColumn}
                    aria-label={`${label} ${seriesLabels[series]} ${count === null ? absent : number.format(count) + '건'}`}
                    aria-pressed={active}
                    onClick={() => setFocused(key)}
                    onFocus={() => setFocused(key)}
                    onPointerEnter={() => setFocused(key)}
                  >
                    {count === null ? (
                      <span className={styles.chartGap} aria-hidden="true">
                        ·
                      </span>
                    ) : (
                      <span
                        className={styles.chartBar}
                        style={{ height: `${(count / ceiling) * 100}%` }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <span className={styles.chartTick} aria-hidden="true">
                    {showTick ? label : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {selected && <SelectedPoint point={selected} available={available} />}
    </figure>
  );
}

function SelectedPoint({ point, available }: { point: CountChartPoint; available: Series[] }) {
  const { label, row } = point;
  const counted = available.filter((key) => key !== 'total' && countFor(row, key) !== null);
  const total = countFor(row, 'total');
  return (
    <div className={styles.chartSelection}>
      <strong>
        {label} · {total === null ? (row ? '부분 집계' : '저장된 집계 없음') : `누적 ${number.format(total)}건`}
      </strong>
      {row && (
        <dl className={styles.breakdown}>
          {counted.map((key) => (
            <div key={key}>
              <dt>{seriesLabels[key]}</dt>
              <dd>{number.format(countFor(row, key) ?? 0)}건</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
