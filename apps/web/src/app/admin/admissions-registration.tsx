import { useState } from 'react';

import { positions } from '@/lib/cms/admissions-contract';

import type { AdminCohort } from './admin-route';
import { AdmissionIdentityFields, positionLabels } from './admissions-fields';
import type { AdmissionsRequests } from './use-admissions-requests';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

export function AdmissionsApplicants({ cohort, requests }: { cohort?: AdminCohort; requests: AdmissionsRequests }) {
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  return (
    <section className={styles.card}>
      <div className={styles.cardHeading}>
        <h2>지원자 개별 등록</h2>
        <p>조회 기수에 지원 정보를 등록합니다. 동일 정보로 다시 등록해도 결과가 유지됩니다.</p>
      </div>
      <form
        method="post"
        className={styles.form}
        onChange={() => setDirty(true)}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const position = positions.find((value) => value === data.get('position'));
          if (
            cohort &&
            position &&
            (await requests.save({
              action: 'applicant',
              cohortId: cohort.id,
              name: String(data.get('name')),
              email: String(data.get('email')),
              position,
            }))
          ) {
            form.reset();
            setDirty(false);
          }
        }}
      >
        <fieldset disabled={requests.disabled || !cohort} className={styles.fields}>
          <p>대상 기수 {cohort ? `${cohort.ordinal}기` : '등록된 기수 없음'}</p>
          <div className={styles.grid}>
            <AdmissionIdentityFields />
          </div>
          <label>
            지원 직군{' '}
            <select name="position">
              {positions.map((position) => (
                <option key={position} value={position}>
                  {positionLabels[position]}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.buttons}>
            <button className={styles.primary}>지원자 등록</button>
          </div>
        </fieldset>
      </form>
      <p className={styles.muted}>지원자 엑셀 등록은 준비 중입니다.</p>
    </section>
  );
}
