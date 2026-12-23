import { memo } from 'react';

import type { OnboardingWorkspace } from '@/lib/cms/onboarding-contract';

import styles from './styles.module.scss';

const trackSummaries = [
  ['APP', 'APP (Android·iOS)'],
  ['BACKEND', '백엔드'],
  ['FRONTEND', '프론트엔드'],
  ['DESIGNER', '디자인'],
] as const;

export const AdmissionsOnboardingSummary = memo(function AdmissionsOnboardingSummary({
  cohortOrdinal,
  summary,
}: {
  cohortOrdinal: number;
  summary: OnboardingWorkspace['summary'];
}) {
  return (
    <section className={styles.card} aria-label="온보딩 요약">
      <div className={styles.onboardingKpiGrid}>
        <div className={styles.onboardingKpiCard}>
          <span className={styles.onboardingKpiLabel}>{cohortOrdinal}기 확정 합류</span>
          <span className={styles.onboardingKpiValue}>{summary.confirmed}명</span>
        </div>
        <div className={styles.onboardingKpiCard}>
          <span className={styles.onboardingKpiLabel}>예비 대기</span>
          <span className={styles.onboardingKpiValue}>{summary.waitlist}명</span>
        </div>
        <div className={styles.onboardingKpiCard}>
          <span className={styles.onboardingKpiLabel}>포기 / 이탈</span>
          <span className={styles.onboardingKpiValue}>{summary.withdrawn}명</span>
        </div>
        <div className={styles.onboardingKpiCard} data-tone={summary.emailUnsent > 0 ? 'warning' : undefined}>
          <span className={styles.onboardingKpiLabel}>메일 미발송</span>
          <span className={styles.onboardingKpiValue}>{summary.emailUnsent}명</span>
        </div>
        <div
          className={styles.onboardingKpiCard}
          data-tone={summary.slackDeactivateNeeded > 0 ? 'danger' : summary.slackPending > 0 ? 'warning' : undefined}
        >
          <span className={styles.onboardingKpiLabel}>슬랙 미입장 / 비활성화</span>
          <span className={styles.onboardingKpiValue}>
            {summary.slackPending} / {summary.slackDeactivateNeeded}
          </span>
        </div>
      </div>

      <div className={styles.onboardingTrackStrip}>
        {trackSummaries.map(([key, label]) => {
          const stat = summary.byTrack[key];
          return (
            <span key={key} className={styles.onboardingTrackChip}>
              <strong>{label}</strong>
              <span>
                확정 {stat.confirmed} · 예비 {stat.waitlist} · 포기 {stat.withdrawn}
              </span>
            </span>
          );
        })}
      </div>
    </section>
  );
});
