'use client';

import { useState } from 'react';

import type { AdmissionsEventSelection, AdmissionsState } from '@/lib/cms/admissions-contract';
import type { RecruitmentControls } from '@/lib/cms/recruitment-contract';

import { AdmissionsApplicants, AdmissionsCohorts } from './admissions-registration';
import { AdmissionsResults } from './admissions-results';
import { AdmissionsSchedule } from './admissions-schedule';
import { ApplicationCountPanel } from './application-count-panel';
import { OrganizerApplicationPanel } from './organizer-application-panel';
import { RecruitmentControlsPanel } from './recruitment-controls-panel';
import { SlackAdmissionsPanel } from './slack-admissions-panel';
import { useAdmissionsRequests } from './use-admissions-requests';

import styles from './styles.module.scss';

const tabs = [
  ['counts', '접수 현황'],
  ['organizer-applications', '운영진 지원현황'],
  ['results', '결과 관리'],
  ['schedule', '발표 일정'],
  ['homepage', '홈페이지 버튼'],
  ['applicants', '지원자 등록'],
  ['cohorts', '기수 관리'],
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
  recruitment,
  initialTab,
}: {
  initial: AdmissionsState;
  recruitment: RecruitmentControls | null;
  initialTab?: string;
}) {
  const [state, setState] = useState(initial);
  const [cohortId, setCohortId] = useState(initial.cohorts[0]?.id ?? 0);
  const [eventId, setEventId] = useState(
    initial.events.find((event) => event.is_current)?.id ?? initial.events[0]?.id ?? 0,
  );
  const [active, setActive] = useState(tabs.find(([tab]) => tab === initialTab)?.[0] ?? 'results');
  const [editingNewEvent, setEditingNewEvent] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const requests = useAdmissionsRequests();
  const { busy, feedback, disabled: savingDisabled, clearFeedback, retryRefresh } = requests;

  function updateEvent({ event, currentEventId }: AdmissionsEventSelection) {
    setState((previous) => ({
      ...previous,
      events: [event, ...previous.events.filter(({ id }) => id !== event.id)]
        .map((item) => ({ ...item, is_current: item.id === currentEventId }))
        .sort((left, right) => right.id - left.id),
    }));
    setEventId(event.id);
    setEditingNewEvent(false);
    setResetVersion((version) => version + 1);
  }

  const selectedEvent = state.events.find(({ id }) => id === eventId);
  const dates = selectedEvent
    ? `${kstDate(selectedEvent.starts_at)}부터 · ${selectedEvent.ends_at ? kstDate(selectedEvent.ends_at) + ' 종료' : '수동 종료'}`
    : '';
  const eventPicker = (
    <label className={styles.eventPicker}>
      발표 이벤트
      <select
        value={eventId}
        disabled={savingDisabled || !state.events.length}
        onChange={(event) => {
          setEventId(Number(event.target.value));
          setEditingNewEvent(false);
          setResetVersion((version) => version + 1);
          clearFeedback();
        }}
      >
        {!state.events.length && <option value={0}>등록된 발표 일정 없음</option>}
        {state.events.map((item) => (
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
          <h1>모집 관리</h1>
          <p>지원 결과, 발표 일정, 홈페이지 모집 버튼을 관리하세요.</p>
        </div>
      </div>
      <div className={styles.tabs} aria-label="모집 업무">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={active === value}
            disabled={busy}
            onClick={() => {
              setActive(value);
              setResetVersion((version) => version + 1);
              clearFeedback();
            }}
          >
            {label}
          </button>
        ))}
      </div>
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

      {active === 'counts' && <ApplicationCountPanel cohorts={state.cohorts} current={recruitment?.cohort} />}
      {active === 'organizer-applications' && <OrganizerApplicationPanel />}
      {active === 'slack-alerts' && <SlackAdmissionsPanel />}
      <div hidden={active !== 'homepage'}>
        <RecruitmentControlsPanel initial={recruitment} cohorts={state.cohorts} />
      </div>
      {(active === 'results' || active === 'schedule') && (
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
        <AdmissionsResults
          selectedEvent={selectedEvent}
          resetVersion={resetVersion}
          requests={requests}
          onOpenSchedule={() => setActive('schedule')}
        />
      )}
      {active === 'schedule' && (
        <AdmissionsSchedule
          selectedEvent={selectedEvent}
          cohorts={state.cohorts}
          cohortId={cohortId}
          requests={requests}
          editingNewEvent={editingNewEvent}
          setEditingNewEvent={setEditingNewEvent}
          onEventChange={updateEvent}
        />
      )}
      {active === 'applicants' && (
        <AdmissionsApplicants
          cohorts={state.cohorts}
          cohortId={cohortId}
          setCohortId={setCohortId}
          requests={requests}
        />
      )}
      {active === 'cohorts' && (
        <AdmissionsCohorts
          cohorts={state.cohorts}
          requests={requests}
          onOpenApplicants={(id) => {
            setCohortId(id);
            setActive('applicants');
          }}
          onCohortsChange={(cohorts) => {
            setState((previous) => ({ ...previous, cohorts }));
            setCohortId((current) => current || cohorts[0]?.id || 0);
          }}
        />
      )}
    </>
  );
}
