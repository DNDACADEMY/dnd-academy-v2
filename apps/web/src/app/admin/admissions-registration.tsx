import { useState } from 'react';

import { type AdmissionsState, positions } from '@/lib/cms/admissions-contract';

import type { AdminCohort } from './admin-route';
import { readAdmissionCohorts } from './admissions-api';
import { AdmissionIdentityFields, positionLabels } from './admissions-fields';
import type { AdmissionsRequests } from './use-admissions-requests';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

type RegistrationProps = {
  cohorts: AdmissionsState['cohorts'];
  requests: AdmissionsRequests;
};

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
      <div className={styles.subtleRow}>
        <span>선택 기수 지원자 엑셀 등록</span>
        <span className={styles.pill} data-tone="neutral">
          양식 준비 중
        </span>
      </div>
    </section>
  );
}

export function AdmissionsCohorts({
  cohorts,
  requests,
  onCohortsChange,
  onOpenApplicants,
}: RegistrationProps & {
  onCohortsChange: (cohorts: AdmissionsState['cohorts']) => void;
  onOpenApplicants: (ordinal: number) => void;
}) {
  return (
    <div className={styles.admissionsGrid}>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <h2>
            등록된 기수 <span>{cohorts.length}개</span>
          </h2>
        </div>
        {cohorts.length ? (
          <ul className={styles.cohortList}>
            {[...cohorts]
              .sort((a, b) => b.ordinal - a.ordinal)
              .map((cohort) => (
                <li key={cohort.id}>
                  <strong>{cohort.ordinal}기</strong>
                  <button type="button" className={styles.quiet} onClick={() => onOpenApplicants(cohort.ordinal)}>
                    지원자 등록 →
                  </button>
                </li>
              ))}
          </ul>
        ) : (
          <p className={styles.empty}>등록된 기수가 없습니다.</p>
        )}
      </section>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <h2>기수 추가</h2>
          <p>지원자 등록에 사용할 기수를 추가합니다.</p>
        </div>
        <form
          method="post"
          className={styles.form}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const ordinal = Number(new FormData(form).get('ordinal'));
            if (
              await requests.save({ action: 'cohort', ordinal }, async () => {
                onCohortsChange(await readAdmissionCohorts());
              })
            )
              form.reset();
          }}
        >
          <fieldset className={styles.fields} disabled={requests.disabled}>
            <label>
              기수 번호 <input name="ordinal" type="number" min="1" required />
            </label>
            <div className={styles.buttons}>
              <button className={styles.primary}>기수 등록</button>
            </div>
          </fieldset>
        </form>
        <div className={styles.subtleRow}>
          <span>기수 엑셀 등록</span>
          <span className={styles.pill} data-tone="neutral">
            양식 준비 중
          </span>
        </div>
      </section>
    </div>
  );
}
