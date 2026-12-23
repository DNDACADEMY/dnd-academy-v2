'use client';

import Link from 'next/link';
import { useState } from 'react';

import type { AdmissionsState } from '@/lib/cms/admissions-contract';
import type { ApplicationCountHistoryRow, ApplicationCounts } from '@/lib/cms/application-count-contract';
import type { OnboardingWorkspace } from '@/lib/cms/onboarding-contract';

import { adminHref, type AdminCohort } from './admin-route';
import { AdmissionsOnboarding } from './admissions-onboarding';
import { AdmissionsApplicants } from './admissions-registration';
import { AdmissionsResults } from './admissions-results';
import { ApplicationCountPanel } from './application-count-panel';
import { OrganizerApplicationPanel } from './organizer-application-panel';
import { useAdmissionsRequests } from './use-admissions-requests';
import { confirmAdminNavigation } from './use-unsaved-changes';

import styles from './styles.module.scss';

const analysisTabs = [
  ['counts', '접수 현황'],
  ['organizer-applications', '운영진 지원현황'],
] as const;
const resultTabs = [
  ['results', '결과 관리'],
  ['applicants', '지원자 등록'],
  ['onboarding', '합류 · 예비 관리'],
] as const;
type AdmissionsTab = (typeof analysisTabs)[number][0] | (typeof resultTabs)[number][0];

const kstDateFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'medium',
  timeStyle: 'short',
});

function kstDate(iso: string) {
  return kstDateFormatter.format(new Date(iso));
}

export default function AdmissionsPanel({
  events = [],
  cohort,
  initialTab: active = 'counts',
  initialEventId,
  initialCounts,
  initialDailyHistory,
  initialOnboarding,
}: {
  events?: AdmissionsState['events'];
  cohort?: AdminCohort;
  initialTab?: AdmissionsTab;
  initialEventId?: number;
  initialCounts?: ApplicationCounts;
  initialDailyHistory?: { through: string; rows: ApplicationCountHistoryRow[] };
  initialOnboarding?: OnboardingWorkspace | null;
}) {
  const resultsView = active === 'results' || active === 'applicants' || active === 'onboarding';
  const title = resultsView ? '지원자 & 합격 발표' : '모집 현황 & 분석';
  const [eventId, setEventId] = useState(
    initialEventId ?? events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0,
  );
  const cohortNumber = cohort?.ordinal;
  const [resetVersion, setResetVersion] = useState(0);
  const requests = useAdmissionsRequests();
  const { busy, feedback, disabled: savingDisabled, clearFeedback, retryRefresh } = requests;

  const selectedEvent = events.find(({ id }) => id === eventId);
  const dates = selectedEvent
    ? `${kstDate(selectedEvent.starts_at)}부터 · ${selectedEvent.ends_at ? kstDate(selectedEvent.ends_at) + ' 종료' : '수동 종료'}`
    : '';
  const eventPicker = (
    <label className={styles.eventPicker}>
      발표 이벤트
      <select
        value={selectedEvent ? eventId : 0}
        disabled={savingDisabled || !events.length}
        onChange={(event) => {
          if (!confirmAdminNavigation()) return;
          setEventId(Number(event.target.value));
          setResetVersion((version) => version + 1);
          clearFeedback();
        }}
      >
        {!selectedEvent && <option value={0}>{events.length ? '발표 이벤트 선택' : '등록된 발표 일정 없음'}</option>}
        {events.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · #{item.id}
            {item.is_current ? ' · 현재 이벤트' : ''}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <div className={styles.pageHeading}>
        <h1>{title}</h1>
        {cohort && !resultsView && (
          <Link className={styles.secondary} href={adminHref({ section: 'cohorts', cohortNumber, tab: 'settings' })}>
            기수 일정 관리 →
          </Link>
        )}
      </div>
      <nav className={styles.tabs} aria-label={title}>
        {(resultsView ? resultTabs : analysisTabs).map(([value, label]) => (
          <Link
            key={value}
            href={adminHref({ section: 'admissions', tab: value, cohortNumber })}
            aria-current={active === value ? 'page' : undefined}
            aria-disabled={savingDisabled || undefined}
            onNavigate={(event) => {
              if (savingDisabled) event.preventDefault();
            }}
          >
            {label}
          </Link>
        ))}
      </nav>
      {feedback &&
        (feedback.kind === 'refresh-error' ? (
          <div className={styles.refreshWarning}>
            <p role="status">저장 완료 · 목록 갱신 실패. {feedback.message}</p>
            <button type="button" onClick={() => void retryRefresh()} disabled={busy}>
              다시 조회
            </button>
          </div>
        ) : (
          <p
            className={feedback.kind === 'error' ? styles.error : styles.status}
            role={feedback.kind === 'error' ? 'alert' : 'status'}
          >
            {feedback.message}
          </p>
        ))}

      {active === 'counts' && (
        <ApplicationCountPanel
          cohortNumber={cohortNumber}
          initialData={initialCounts}
          initialDailyHistory={initialDailyHistory}
        />
      )}
      {active === 'organizer-applications' && <OrganizerApplicationPanel />}
      {active === 'results' && (
        <>
          <section className={`${styles.card} ${styles.eventCard}`} aria-label="합격 발표 이벤트">
            {eventPicker}
            {selectedEvent && (
              <div className={styles.eventStatus}>
                <span className={styles.pill} data-tone={selectedEvent.ready ? 'success' : 'warning'}>
                  {selectedEvent.ready ? '공개 준비 완료' : '공개 준비 전'}
                </span>
                <span>{dates} (KST)</span>
              </div>
            )}
            <Link
              className={styles.secondary}
              href={adminHref(
                { section: 'cohorts', tab: 'announcements', cohortNumber, event: selectedEvent?.id },
                '#announcements',
              )}
            >
              발표 일정 설정 →
            </Link>
          </section>
          {initialEventId && !selectedEvent && (
            <p role="alert">선택한 기수에서 요청한 발표 이벤트를 찾을 수 없습니다.</p>
          )}
          <AdmissionsResults selectedEvent={selectedEvent} resetVersion={resetVersion} requests={requests} />
        </>
      )}
      {active === 'applicants' && <AdmissionsApplicants cohort={cohort} events={events} requests={requests} />}
      {active === 'onboarding' && (
        <AdmissionsOnboarding cohort={cohort} events={events} initialWorkspace={initialOnboarding} />
      )}
    </>
  );
}
