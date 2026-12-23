'use client';

import { useEffect, useState } from 'react';

import {
  type ApplicationCountHistoryRow,
  type ApplicationCounts,
  type ApplicationTrack,
  applicationTracks,
  developerPositions,
  type DeveloperPosition,
} from '@/lib/cms/application-count-contract';

import { ApplicationCountHistory } from './application-count-history';
import { summarizeApplicationCounts } from './application-count-summary';
import { RecruitmentAnalyticsPanel } from './recruitment-analytics-panel';

import styles from './application-count-panel.module.scss';
import adminStyles from './styles.module.scss';

const hourMs = 60 * 60 * 1000;
const refreshOffsetMs = 60 * 1000;
const number = new Intl.NumberFormat('ko-KR');
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'short',
  timeStyle: 'medium',
});
const tracks = Object.entries(applicationTracks) as [ApplicationTrack, string][];

export function ApplicationCountPanel({
  cohortNumber,
  initialData,
  initialDailyHistory,
}: {
  cohortNumber?: number;
  initialData?: ApplicationCounts;
  initialDailyHistory?: { through: string; rows: ApplicationCountHistoryRow[] };
}) {
  return (
    <section className={adminStyles.card} aria-labelledby="application-count-heading">
      <div className={styles.heading}>
        <h2 id="application-count-heading">접수 현황</h2>
        {cohortNumber && <span className={adminStyles.muted}>{cohortNumber}기</span>}
      </div>
      {cohortNumber ? (
        <Counts
          key={cohortNumber}
          ordinal={cohortNumber}
          initialData={initialData}
          initialDailyHistory={initialDailyHistory}
        />
      ) : (
        <p>등록된 기수가 없습니다.</p>
      )}
    </section>
  );
}

function Counts({
  ordinal,
  initialData,
  initialDailyHistory,
}: {
  ordinal: number;
  initialData?: ApplicationCounts;
  initialDailyHistory?: { through: string; rows: ApplicationCountHistoryRow[] };
}) {
  const [data, setData] = useState<ApplicationCounts | undefined>(initialData);
  const [error, setError] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [busy, setBusy] = useState(initialData === undefined);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    function scheduleNext() {
      // Query the stored snapshot after the hourly collector has had time to write it.
      const now = Date.now();
      const next = (Math.floor((now - refreshOffsetMs) / hourMs) + 1) * hourMs + refreshOffsetMs;
      timer = setTimeout(load, next - now);
    }
    async function load() {
      setBusy(true);
      try {
        const response = await fetch('/api/admin/admissions/counts?cohort=' + ordinal, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status === 403) {
            setData(undefined);
            setPermissionDenied(true);
            setError('모집 담당 권한이 필요합니다.');
            return;
          }
          throw new Error();
        }
        const result: ApplicationCounts = await response.json();
        if (!controller.signal.aborted) {
          setData(result);
          setPermissionDenied(false);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) setError('접수 현황을 가져오지 못했습니다. 다시 조회해 주세요.');
      } finally {
        if (!controller.signal.aborted) {
          setBusy(false);
          scheduleNext();
        }
      }
    }

    if (refresh === 0 && initialData !== undefined) {
      scheduleNext();
    } else {
      void load();
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [ordinal, refresh, initialData]);

  const { complete, total } = summarizeApplicationCounts(data);
  const unclassified = data?.development?.unclassified ?? 0;
  const development = Object.entries(data?.development?.positions ?? {}).filter(([role]) => role !== 'backend') as [
    DeveloperPosition,
    number,
  ][];

  return (
    <>
      <div className={styles.summary}>
        <div>
          <p>{complete ? '전체 접수' : '확인된 접수'}</p>
          <strong>{total !== null ? number.format(total) + '건' : '—'}</strong>
        </div>
        <button type="button" disabled={busy} onClick={() => setRefresh((previous) => previous + 1)}>
          다시 조회
        </button>
      </div>
      {error && (
        <p role="alert" className={adminStyles.error}>
          {error}
        </p>
      )}
      <dl className={styles.tracks} aria-label="직군별 접수" aria-busy={busy}>
        {tracks.map(([track, label]) => {
          const result = data?.tracks[track];
          return (
            <div key={track}>
              <dt>{label}</dt>
              <dd>
                <span className={styles.trackCount}>
                  <span>{typeof result === 'object' ? number.format(result.count) + '건' : '—'}</span>
                  {typeof result === 'object' && total !== null && (
                    <span className={styles.trackPercent}>
                      {percent.format(total === 0 ? 0 : result.count / total)}
                    </span>
                  )}
                </span>
                {typeof result === 'object' && total !== null && (
                  <progress
                    className={styles.trackProgress}
                    aria-hidden="true"
                    max={Math.max(1, total)}
                    value={result.count}
                  />
                )}
                <small>
                  {typeof result === 'object' ? (
                    <time dateTime={result.readAt}>{time.format(new Date(result.readAt))} 확인</time>
                  ) : result === 'unconfigured' ? (
                    '저장된 집계 없음'
                  ) : result === 'unavailable' ? (
                    '이번 집계 누락'
                  ) : (
                    '집계 대기'
                  )}
                </small>
              </dd>
            </div>
          );
        })}
      </dl>
      {development.length > 0 && (
        <dl className={styles.breakdown} aria-label="프론트엔드와 모바일 세부 직군">
          {development.map(([role, count]) => (
            <div key={role}>
              <dt>{developerPositions[role]}</dt>
              <dd>{number.format(count)}건</dd>
            </div>
          ))}
        </dl>
      )}
      {unclassified > 0 && (
        <p className={adminStyles.muted}>개발자 미분류 {number.format(unclassified)}건은 전체에만 포함했습니다.</p>
      )}
      <p className={adminStyles.muted}>
        {data?.hourAt ? (
          <>
            <time dateTime={data.hourAt}>{time.format(new Date(data.hourAt))}</time>{' '}
            {data.origin === 'backfill' ? ' 시트에서 복원한 집계 (KST)' : ' 정각 집계 (KST)'}
          </>
        ) : (
          '모집 기간 중 매시 정각에 집계합니다.'
        )}
      </p>
      {data?.hourAt && (
        <ApplicationCountHistory
          ordinal={ordinal}
          latestHour={data.hourAt}
          refresh={refresh}
          initialDaily={initialDailyHistory}
        />
      )}
      {!permissionDenied && <RecruitmentAnalyticsPanel ordinal={ordinal} />}
    </>
  );
}
