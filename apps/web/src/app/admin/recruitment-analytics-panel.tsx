'use client';

import { useEffect, useState } from 'react';

import type { RecruitmentAnalytics } from '@/lib/cms/recruitment-analytics-contract';

import { adminGet, AdminRequestError } from './admin-request';

import styles from './application-count-panel.module.scss';
import adminStyles from './styles.module.scss';

const number = new Intl.NumberFormat('ko-KR');
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
const unavailable = {
  unconfigured: 'GA4 보고서 연결 설정이 필요합니다.',
  cohort_unavailable: 'GA4 지표는 모집 설정에 연결된 기수에서 조회할 수 있습니다.',
  pending: 'GA4 집계 대상 기간이 아직 시작되지 않았습니다.',
} as const;

export function RecruitmentAnalyticsPanel({ ordinal }: { ordinal: number }) {
  const [data, setData] = useState<RecruitmentAnalytics>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await adminGet<RecruitmentAnalytics>(`/api/admin/admissions/analytics?cohort=${ordinal}`, {
          signal: controller.signal,
          fallbackMessage: 'GA4 집계를 가져오지 못했습니다.',
        });
        if (!controller.signal.aborted) setData(result);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(
          failure instanceof AdminRequestError && failure.status === 403
            ? '모집 담당 권한이 필요합니다.'
            : failure instanceof Error
              ? failure.message
              : 'GA4 집계를 가져오지 못했습니다.',
        );
      }
    }
    void load();
    return () => controller.abort();
  }, [ordinal, retry]);

  return (
    <section aria-labelledby="recruitment-analytics-heading">
      <h3 id="recruitment-analytics-heading">모집 유입 · 지원 폼 이동</h3>
      {error ? (
        <div className={styles.summary}>
          <p role="alert">{error}</p>
          <button
            type="button"
            onClick={() => {
              setError('');
              setRetry((value) => value + 1);
            }}
          >
            다시 조회
          </button>
        </div>
      ) : !data ? (
        <div role="status" aria-label="GA4 집계 조회 중" className={styles.analyticsSkeleton}>
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} aria-hidden="true" />
          ))}
        </div>
      ) : data.status === 'available' ? (
        <>
          <p className={adminStyles.muted}>
            {data.startDate} ~ {data.endDate} (KST) · GA4 보고서는 집계 지연이 있을 수 있습니다.
          </p>
          <dl className={styles.tracks}>
            <div>
              <dt>홈페이지 유입</dt>
              <dd>{number.format(data.sessions)} 세션</dd>
            </div>
            <div>
              <dt>지원 폼 이동률</dt>
              <dd>{data.formClickRate === null ? '—' : percent.format(data.formClickRate)}</dd>
            </div>
            <div>
              <dt>디자이너 폼 클릭</dt>
              <dd>{number.format(data.forms.designer)}회</dd>
            </div>
            <div>
              <dt>개발자 폼 클릭</dt>
              <dd>{number.format(data.forms.developer)}회</dd>
            </div>
          </dl>
          {data.sources.length > 0 && (
            <>
              <h4>유입 출처 상위 {data.sources.length}개</h4>
              <dl className={styles.breakdown}>
                {data.sources.map(({ source, sessions }) => (
                  <div key={source}>
                    <dt>{source === '(direct)' ? '직접 유입' : source}</dt>
                    <dd>{number.format(sessions)} 세션</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {data.partial && <p className={adminStyles.muted}>GA4 보고서에서 일부 데이터가 생략되거나 묶였습니다.</p>}
        </>
      ) : (
        <p className={adminStyles.muted}>{unavailable[data.status]}</p>
      )}
    </section>
  );
}
