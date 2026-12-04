'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { AdmissionsEventSelection, AdmissionsState } from '@/lib/cms/admissions-contract';

import { AdmissionsSchedule } from './admissions-schedule';
import { useAdmissionsRequests } from './use-admissions-requests';
import { confirmAdminNavigation } from './use-unsaved-changes';

import styles from './styles.module.scss';

export function CohortAnnouncements({
  cohort,
  initial,
  selected,
}: {
  cohort: AdmissionsState['cohorts'][number];
  initial: AdmissionsState['events'];
  selected?: number;
}) {
  const router = useRouter();
  const [events, setEvents] = useState(initial);
  const [eventId, setEventId] = useState(
    initial.find(({ id }) => id === selected)?.id ?? initial.find(({ is_current }) => is_current)?.id ?? initial[0]?.id,
  );
  const [editingNewEvent, setEditingNewEvent] = useState(false);
  const requests = useAdmissionsRequests();
  const { feedback } = requests;
  const event = events.find(({ id }) => id === eventId);

  function updateEvent({ event, currentEventId }: AdmissionsEventSelection) {
    setEvents((previous) =>
      [event, ...previous.filter(({ id }) => id !== event.id)].map((item) => ({
        ...item,
        is_current: item.id === currentEventId,
      })),
    );
    setEventId(event.id);
    setEditingNewEvent(false);
    router.refresh();
  }

  return (
    <div className={styles.fields}>
      {events.length > 0 && (
        <label className={styles.eventPicker}>
          발표 이벤트
          <select
            value={eventId}
            disabled={requests.disabled}
            onChange={(event) => {
              if (!confirmAdminNavigation()) return;
              setEventId(Number(event.target.value));
              setEditingNewEvent(false);
              requests.clearFeedback();
            }}
          >
            {events.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
                {event.is_current ? ' · Passboard 현재 이벤트' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {event && <p className={styles.muted}>{event.ready ? '결과 공개 준비 완료' : '결과 공개 준비 전'}</p>}
      {feedback?.kind === 'refresh-error' ? (
        <div className={styles.refreshWarning}>
          <p role="status">저장 완료 · 목록 갱신 실패. {feedback.message}</p>
          <button type="button" disabled={requests.busy} onClick={() => void requests.retryRefresh()}>
            다시 조회
          </button>
        </div>
      ) : (
        feedback && (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={feedback.kind === 'error' ? styles.error : styles.status}
          >
            {feedback.message}
          </p>
        )
      )}
      <AdmissionsSchedule
        key={eventId ?? 'new'}
        selectedEvent={event}
        cohortId={cohort.id}
        requests={requests}
        editingNewEvent={editingNewEvent}
        setEditingNewEvent={setEditingNewEvent}
        onEventChange={updateEvent}
      />
    </div>
  );
}
