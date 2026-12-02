'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import {
  type ApplicationCountHistoryRow,
  type DeveloperPosition,
  developerPositions,
} from '@/lib/cms/application-count-contract';

import styles from './application-count-panel.module.scss';

const seriesLabels = { designer: '디자이너', ...developerPositions, unclassified: '개발자 미분류', total: '전체' };
const seriesAppearance = {
  designer: { color: '#963ab2', dash: [] },
  backend: { color: '#1c56ae', dash: [] },
  frontend: { color: '#067c61', dash: [] },
  android: { color: '#ad5313', dash: [5, 3] },
  ios: { color: '#c32d56', dash: [2, 3] },
  reactNative: { color: '#087991', dash: [8, 3] },
  flutter: { color: '#5741ab', dash: [6, 2, 2, 2] },
  unclassified: { color: '#586477', dash: [2, 3] },
  total: { color: '#1f2937', dash: [8, 4] },
};
const seriesKeys = Object.keys(seriesLabels) as Series[];
const number = new Intl.NumberFormat('ko-KR');

type Series = 'total' | 'designer' | DeveloperPosition | 'unclassified';
type Trend = { key: Series; values: (number | null)[] };
export type CountChartPoint = { key: string; label: string; row?: ApplicationCountHistoryRow };

function countFor(row: ApplicationCountHistoryRow | undefined, series: Series): number | null {
  if (!row) return null;
  if (series === 'designer') return row.designer;
  if (series === 'unclassified') return row.unclassified;
  if (series !== 'total') return row.positions[series] ?? null;
  if (row.designer === null || row.unclassified === null) return null;
  return Object.values(row.positions).reduce((sum, count) => sum + count, row.designer + row.unclassified);
}

function axisStep(peak: number) {
  const target = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= target) ?? 10;
  return Math.ceil(factor * magnitude);
}

export function ApplicationCountChart({ points, title }: { points: CountChartPoint[]; title: string }) {
  const [hidden, setHidden] = useState<Series[]>(['total']);
  const [focused, setFocused] = useState<string>();
  const { available, trends } = useMemo(() => {
    const available = seriesKeys.filter((key) =>
      points.some(({ row }) => (key === 'unclassified' ? (row?.unclassified ?? 0) > 0 : countFor(row, key) !== null)),
    );
    const trends = available
      .filter((key) => !hidden.includes(key))
      .map((key) => ({
        key,
        values: points.map(({ row }) => countFor(row, key)),
      }));
    return { available, trends };
  }, [points, hidden]);
  if (!points.length) return null;

  const activeSeries = trends.map(({ key }) => key);
  const peak = Math.max(0, ...trends.flatMap(({ values }) => values.map((value) => value ?? 0)));
  const step = axisStep(peak);
  const ceiling = step * 4;
  const selected =
    points.find(({ key }) => key === focused) ?? points.findLast(({ row }) => row) ?? points[points.length - 1];
  const total = countFor(selected.row, 'total');
  const tickStep = Math.max(1, Math.ceil((points.length - 1) / 8));
  const last = points.length - 1;

  function toggleSeries(key: Series) {
    setHidden((previous) => (previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]));
  }

  return (
    <figure className={styles.chart} aria-label={title}>
      <figcaption className={styles.chartHeader}>
        <span>{title}</span>
        <span className={styles.chartReading}>
          <span>{selected.label}</span>
          <strong>
            {total === null ? (selected.row ? '부분 집계' : '집계 없음') : `누적 ${number.format(total)}건`}
          </strong>
        </span>
      </figcaption>
      <div className={styles.chartLegend} role="group" aria-label="그래프 직군">
        {available.map((key) => (
          <button key={key} type="button" aria-pressed={!hidden.includes(key)} onClick={() => toggleSeries(key)}>
            <SeriesSwatch series={key} />
            {seriesLabels[key]}
          </button>
        ))}
      </div>
      {trends.length ? (
        <div className={styles.chartFrame}>
          <div className={styles.chartAxis} aria-label="접수 건수">
            {[4, 3, 2, 1, 0].map((tick) => (
              <span key={tick}>{number.format(step * tick)}</span>
            ))}
          </div>
          <div className={styles.chartScroll}>
            <div
              className={styles.chartColumns}
              style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}
            >
              <TrendLines trends={trends} ceiling={ceiling} />
              {points.map(({ key, label, row }, index) => {
                const edge = index === 0 || index === last;
                const showTick = edge || (index % tickStep === 0 && last - index >= tickStep);
                const smallScreenTick = edge || (index % (tickStep * 2) === 0 && last - index >= tickStep * 2);
                const counts = activeSeries.map((series) => {
                  const count = countFor(row, series);
                  const absent = row && series === 'total' ? '부분 집계' : '집계 없음';
                  return `${seriesLabels[series]} ${count === null ? absent : number.format(count) + '건'}`;
                });
                return (
                  <div key={key} className={styles.chartSlot}>
                    <button
                      type="button"
                      className={styles.chartColumn}
                      aria-label={`${label}, ${counts.join(', ')}`}
                      aria-pressed={selected.key === key}
                      onClick={() => setFocused(key)}
                      onFocus={() => setFocused(key)}
                      onPointerEnter={() => setFocused(key)}
                    />
                    {selected.key === key && (
                      <div className={styles.chartMarkers} aria-hidden="true">
                        {trends.map(({ key: series, values }) => {
                          const count = values[index];
                          return count === null ? null : (
                            <span
                              key={series}
                              style={{
                                top: `${(1 - count / ceiling) * 100}%`,
                                backgroundColor: seriesAppearance[series].color,
                              }}
                            />
                          );
                        })}
                      </div>
                    )}
                    <span
                      className={styles.chartTick}
                      data-small-screen={smallScreenTick || undefined}
                      aria-hidden="true"
                    >
                      {showTick ? label : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <p>그래프에 표시할 직군을 선택해 주세요.</p>
      )}
      {selected.row && <SelectedValues row={selected.row} activeSeries={activeSeries} />}
    </figure>
  );
}

function TrendLines({ trends, ceiling }: { trends: Trend[]; ceiling: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const plot = canvas.current;
    const context = plot?.getContext('2d');
    if (!plot || !context) return;
    const target = plot;
    const ctx = context;

    function draw() {
      const { width, height } = target.getBoundingClientRect();
      if (!width || !height) return;
      const pixelRatio = window.devicePixelRatio || 1;
      target.width = Math.round(width * pixelRatio);
      target.height = Math.round(height * pixelRatio);
      ctx.scale(pixelRatio, pixelRatio);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const { key, values } of trends) {
        const { color, dash } = seriesAppearance[key];
        const positions = values.map((value, index) =>
          value === null
            ? null
            : {
                x: ((index + 0.5) * width) / values.length,
                y: 8 + (1 - value / ceiling) * (height - 16),
              },
        );

        ctx.strokeStyle = color;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let previousObserved = false;
        for (const point of positions) {
          if (point) {
            if (previousObserved) ctx.lineTo(point.x, point.y);
            else ctx.moveTo(point.x, point.y);
          }
          previousObserved = point !== null;
        }
        ctx.stroke();

        ctx.fillStyle = color;
        positions.forEach((point, index) => {
          if (!point || positions[index - 1] || positions[index + 1]) return;
          ctx.beginPath();
          ctx.arc(point.x, point.y, 2.5, 0, 2 * Math.PI);
          ctx.fill();
        });
      }
    }

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(plot);
    return () => observer.disconnect();
  }, [trends, ceiling]);

  return <canvas ref={canvas} className={styles.chartLines} aria-hidden="true" />;
}

function SeriesSwatch({ series }: { series: Series }) {
  const { color, dash } = seriesAppearance[series];
  return (
    <span
      className={styles.seriesSwatch}
      style={{ color, borderTopStyle: dash.length ? 'dashed' : 'solid' }}
      aria-hidden="true"
    />
  );
}

function SelectedValues({ row, activeSeries }: { row: ApplicationCountHistoryRow; activeSeries: Series[] }) {
  const positions = activeSeries.filter((key) => key !== 'total');
  if (!positions.length) return null;

  return (
    <dl className={styles.chartValues} aria-label="선택한 시점의 직군별 접수">
      {positions.map((key) => {
        const count = countFor(row, key);
        return (
          <div key={key}>
            <dt>
              <SeriesSwatch series={key} />
              {seriesLabels[key]}
            </dt>
            <dd>{count === null ? '—' : number.format(count) + '건'}</dd>
          </div>
        );
      })}
    </dl>
  );
}
