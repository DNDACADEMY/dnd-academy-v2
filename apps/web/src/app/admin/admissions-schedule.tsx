import { useState } from 'react';

import type { AdmissionsEventSelection, AdmissionsMutation, AdmissionsState } from '@/lib/cms/admissions-contract';

import { readAdmissionEvent } from './admissions-api';
import { EditorActionBar, editorStatuses } from './editor-action-bar';
import type { AdmissionsRequests } from './use-admissions-requests';
import { confirmAdminNavigation, useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

function readKstInput(field: FormDataEntryValue | null) {
  const value = String(field ?? '');
  return value ? `${value}${value.length === 16 ? ':00' : ''}+09:00` : null;
}

function kstInput(iso: string | null | undefined) {
  return iso ? new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 19) : '';
}

export function AdmissionsSchedule({
  selectedEvent,
  cohortId,
  requests,
  editingNewEvent,
  setEditingNewEvent,
  onEventChange,
}: {
  selectedEvent?: AdmissionsState['events'][number];
  cohortId: number;
  requests: AdmissionsRequests;
  editingNewEvent: boolean;
  setEditingNewEvent: (editing: boolean) => void;
  onEventChange: (selection: AdmissionsEventSelection) => void;
}) {
  const eventId = selectedEvent?.id ?? 0;
  const schedule = editingNewEvent ? undefined : selectedEvent;
  const savingDisabled = requests.disabled;
  const formKey = schedule ? JSON.stringify(schedule) : 'new';
  const [dirtyForm, setDirtyForm] = useState<string>();
  useUnsavedChanges(dirtyForm === formKey);

  async function saveSchedule(request: Extract<AdmissionsMutation, { action: 'event' | 'ready' | 'close' }>) {
    const saved = await requests.save(request, async ({ id }) => {
      if (typeof id === 'number') onEventChange(await readAdmissionEvent(id));
    });
    if (saved && request.action === 'event') setDirtyForm(undefined);
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <div>
            <h2>{schedule ? '발표 일정 편집' : '새 발표 일정'}</h2>
            <p>모든 시각은 한국 표준시(KST)입니다.</p>
          </div>
          {selectedEvent && (
            <button
              type="button"
              disabled={savingDisabled}
              onClick={() => {
                if (confirmAdminNavigation()) {
                  setDirtyForm(undefined);
                  setEditingNewEvent(!editingNewEvent);
                }
              }}
            >
              {editingNewEvent ? '기존 일정으로' : '＋ 새 일정'}
            </button>
          )}
        </div>
        <form
          method="post"
          className={styles.form}
          key={formKey}
          onChange={() => setDirtyForm(formKey)}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const startsAt = readKstInput(data.get('start'));
            if (!startsAt) return;
            void saveSchedule({
              action: 'event',
              id: schedule?.id ?? Number(data.get('id')),
              cohortId,
              name: String(data.get('name')),
              startsAt,
              endsAt: readKstInput(data.get('end')),
              current: data.get('current') === 'on',
            });
          }}
        >
          <fieldset disabled={savingDisabled} className={`${styles.fields} ${styles.editorBody}`}>
            <div className={styles.grid}>
              <label>
                이벤트 ID{' '}
                <input name="id" type="number" min="1" required defaultValue={schedule?.id} readOnly={!!schedule} />
              </label>
            </div>
            <label>
              표시명 <input name="name" required maxLength={160} defaultValue={schedule?.name} />
            </label>
            <div className={styles.grid}>
              <label>
                발표 시작 (KST){' '}
                <input
                  name="start"
                  type="datetime-local"
                  step="1"
                  defaultValue={kstInput(schedule?.starts_at)}
                  required
                />
              </label>
              <label>
                발표 종료 (KST, 선택){' '}
                <input name="end" type="datetime-local" step="1" defaultValue={kstInput(schedule?.ends_at)} />
              </label>
            </div>
            <label>
              <input name="current" type="checkbox" defaultChecked={schedule?.is_current ?? false} /> Passboard의 현재
              이벤트로 표시
            </label>
            <p className={styles.muted}>일정을 저장하면 공개 준비 상태를 다시 확정해야 합니다.</p>
          </fieldset>
          <EditorActionBar
            status={
              requests.busy
                ? editorStatuses.busy
                : dirtyForm === formKey
                  ? editorStatuses.dirty
                  : schedule
                    ? { label: '저장된 발표 일정', tone: 'neutral' }
                    : { label: '일정 미등록', tone: 'neutral' }
            }
          >
            <button type="submit" className={styles.primary} disabled={savingDisabled}>
              일정 저장
            </button>
          </EditorActionBar>
        </form>
      </section>
      {schedule && (
        <section className={`${styles.card} ${styles.noticeCard}`}>
          <div>
            <h2>조회 공개 설정</h2>
            <p>공개 준비가 끝났고 발표 시작 시각이 지난 경우에 결과 조회가 열립니다.</p>
          </div>
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.primary}
              disabled={savingDisabled || selectedEvent?.ready}
              onClick={() => {
                if (window.confirm(`${schedule.name}의 공개 준비를 확정할까요?`))
                  void saveSchedule({ action: 'ready', eventId });
              }}
            >
              공개 준비 확정
            </button>
            <button
              type="button"
              className={styles.danger}
              disabled={savingDisabled || !selectedEvent?.ready}
              onClick={() => {
                if (window.confirm(`${schedule.name}의 결과 조회를 닫을까요?`))
                  void saveSchedule({ action: 'close', eventId });
              }}
            >
              조회 닫기
            </button>
          </div>
        </section>
      )}
    </>
  );
}
