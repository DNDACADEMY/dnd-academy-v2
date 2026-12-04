'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { AdmissionsState } from '@/lib/cms/admissions-contract';

import { adminHref, type AdminCohort } from './admin-route';
import { AdmissionsApplicants, AdmissionsCohorts } from './admissions-registration';
import { AdmissionsResults } from './admissions-results';
import { ApplicationCountPanel } from './application-count-panel';
import { OrganizerApplicationPanel } from './organizer-application-panel';
import { useAdmissionsRequests } from './use-admissions-requests';

import styles from './styles.module.scss';

const tabs = [
  ['counts', '접수 현황'],
  ['organizer-applications', '운영진 지원현황'],
  ['results', '결과 관리'],
  ['applicants', '지원자 등록'],
  ['cohorts', '기수 등록'],
  ['slack-alerts', 'Slack 알림'],
] as const;

function kstDate(iso: string) {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export default function AdmissionsPanel({
  initial,
  cohort,
  initialTab = 'counts',
  initialEventId,
  registrationOnly = false,
}: {
  initial: AdmissionsState;
  cohort?: AdminCohort;
  initialTab?: string;
  initialEventId?: number;
  registrationOnly?: boolean;
}) {
  const router = useRouter();
  const [cohorts, setCohorts] = useState(initial.cohorts);
  const events = initial.events.filter(({ cohort_id }) => cohort_id === cohort?.id);
  const [eventId, setEventId] = useState(
    initialEventId ?? events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0,
  );
  const active = tabs.find(([tab]) => tab === initialTab)?.[0] ?? 'counts';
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
        <div>
          <h1>{registrationOnly ? '기수 등록' : '모집 관리'}</h1>
          {!registrationOnly && <p>접수 현황, 지원자, 결과를 관리하세요.</p>}
        </div>
        <Link
          href={adminHref({
            section: 'cohorts',
            cohortNumber,
            tab: selectedEvent ? 'announcements' : undefined,
            event: selectedEvent?.id,
          })}
        >
          기수 일정 관리
        </Link>
      </div>
      {!registrationOnly && (
        <nav className={styles.tabs} aria-label="모집 업무">
          {tabs.map(([value, label]) => {
            const destination =
              value === 'cohorts'
                ? { section: 'cohorts', tab: 'new' }
                : value === 'slack-alerts'
                  ? { section: 'weekly-notices', tab: 'recruitment-alerts' }
                  : { section: 'admissions', tab: value };
            return (
              <Link
                key={value}
                href={adminHref({ ...destination, cohortNumber })}
                aria-current={active === value ? 'page' : undefined}
                aria-disabled={savingDisabled || undefined}
                onNavigate={(event) => {
                  if (savingDisabled) event.preventDefault();
                }}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      )}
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

      {active === 'counts' && <ApplicationCountPanel cohortNumber={cohortNumber} />}
      {active === 'organizer-applications' && <OrganizerApplicationPanel />}
      {active === 'results' && (
        <section className={`${styles.card} ${styles.eventCard}`}>
          {eventPicker}
          {selectedEvent && (
            <div className={styles.eventStatus}>
              <span className={styles.pill} data-tone={selectedEvent.ready ? 'green' : 'neutral'}>
                {selectedEvent.ready ? '공개 준비 완료' : '공개 준비 전'}
              </span>
              <span>{dates} (KST)</span>
            </div>
          )}
        </section>
      )}

      {active === 'results' && (
        <>
          {initialEventId && !selectedEvent && (
            <p role="alert">선택한 기수에서 요청한 발표 이벤트를 찾을 수 없습니다.</p>
          )}
          <AdmissionsResults
            selectedEvent={selectedEvent}
            cohortNumber={cohortNumber}
            resetVersion={resetVersion}
            requests={requests}
          />
        </>
      )}
      {active === 'applicants' && <AdmissionsApplicants cohort={cohort} requests={requests} />}
      {registrationOnly && (
        <AdmissionsCohorts
          cohorts={cohorts}
          requests={requests}
          onOpenApplicants={(ordinal) =>
            router.push(adminHref({ section: 'admissions', tab: 'applicants', cohortNumber: ordinal }))
          }
          onCohortsChange={(updated) => {
            setCohorts(updated);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
