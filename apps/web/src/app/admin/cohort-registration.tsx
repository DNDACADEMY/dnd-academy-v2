'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';

import { type AdminCohort, adminHref, type AdminHref } from './admin-route';
import { readAdmissionCohorts } from './admissions-api';
import { useAdmissionsRequests } from './use-admissions-requests';
import { confirmAdminNavigation, useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

export function CohortRegistration({ returnHref }: { returnHref: AdminHref }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [created, setCreated] = useState<AdminCohort>();
  const [dirty, setDirty] = useState(false);
  const requests = useAdmissionsRequests();
  const { feedback } = requests;
  useUnsavedChanges(dirty);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function close() {
    if (!requests.busy && confirmAdminNavigation()) {
      dialog.current?.close();
      router.replace(returnHref, { scroll: false });
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className={styles.cohortRegistrationDialog}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className={styles.cardHeading}>
        <h2 id={title}>새 기수 등록</h2>
        <button type="button" onClick={close} disabled={requests.busy}>
          닫기
        </button>
      </header>
      <form
        className={styles.form}
        onChange={() => setDirty(true)}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const ordinal = Number(new FormData(form).get('ordinal'));
          setCreated(undefined);
          const saved = await requests.save({ action: 'cohort', ordinal }, async () => {
            const updated = (await readAdmissionCohorts()).find((cohort) => cohort.ordinal === ordinal);
            if (!updated) throw new Error('등록한 기수를 목록에서 찾을 수 없습니다.');
            setCreated(updated);
            router.refresh();
          });
          if (saved) {
            form.reset();
            setDirty(false);
          }
        }}
      >
        <fieldset className={styles.fields} disabled={requests.disabled}>
          <label>
            기수 번호 <input name="ordinal" type="number" min="1" max="10000" required />
          </label>
          <button className={styles.primary}>기수 등록</button>
        </fieldset>
        {feedback?.kind === 'refresh-error' ? (
          <div className={styles.fields}>
            <p role="status">저장 완료 · 목록 갱신 실패. {feedback.message}</p>
            <button type="button" disabled={requests.busy} onClick={() => void requests.retryRefresh()}>
              다시 조회
            </button>
          </div>
        ) : (
          feedback && <p role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>
        )}
        {created && (
          <Link
            className={styles.secondary}
            href={adminHref({ section: 'cohorts', tab: 'settings', cohortNumber: created.ordinal })}
          >
            {created.ordinal}기 일정으로 이동 →
          </Link>
        )}
      </form>
    </dialog>
  );
}
