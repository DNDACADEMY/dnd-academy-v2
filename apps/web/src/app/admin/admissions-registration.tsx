import { useState } from 'react';

import { type AdmissionsState, type AdmissionsWriteResult, positions } from '@/lib/cms/admissions-contract';

import type { AdminCohort } from './admin-route';
import { AdmissionsApplicantListCard } from './admissions-applicant-list';
import { AdmissionIdentityFields, positionLabels } from './admissions-fields';
import { parseApplicantCsv } from './parse-result-csv';
import type { AdmissionsRequests } from './use-admissions-requests';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

const sampleApplicantCsv = '\uFEFFname,email,position\r\n테스트,test@example.com,BACKEND\r\n';

export function AdmissionsApplicants({
  cohort,
  events = [],
  requests,
}: {
  cohort?: AdminCohort;
  events?: AdmissionsState['events'];
  requests: AdmissionsRequests;
}) {
  const [dirty, setDirty] = useState(false);
  const [csvDirty, setCsvDirty] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  useUnsavedChanges(dirty || csvDirty);

  async function refreshListIfChanged(result: AdmissionsWriteResult) {
    if (result.outcome === 'saved' && result.changed !== 0) {
      setListVersion((version) => version + 1);
    }
  }
  return (
    <>
      <div className={styles.admissionsGrid}>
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
                (await requests.save(
                  {
                    action: 'applicant',
                    cohortId: cohort.id,
                    name: String(data.get('name')),
                    email: String(data.get('email')),
                    position,
                  },
                  refreshListIfChanged,
                ))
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
        </section>
        <section className={styles.card}>
          <div className={styles.cardHeading}>
            <h2>지원자 CSV 일괄 등록</h2>
            <p>조회 기수에 지원자를 암호화해 일괄 등록합니다. 파일은 최대 1 MiB, 1,000행까지 올릴 수 있습니다.</p>
          </div>
          <form
            method="post"
            className={styles.form}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!cohort) return;
              const form = event.currentTarget;
              const file = new FormData(form).get('csv');
              const saved = await requests.save(async () => {
                if (!(file instanceof File) || !file.size || file.size > 1024 * 1024)
                  throw new Error('1 MiB 이하 지원자 CSV를 선택해 주세요.');
                const rows = parseApplicantCsv(await file.text());
                if (window.confirm(`${cohort.ordinal}기에 지원자 ${rows.length}명을 등록할까요?`))
                  return { action: 'applicants', cohortId: cohort.id, rows };
              }, refreshListIfChanged);
              if (saved) {
                form.reset();
                setCsvDirty(false);
              }
            }}
          >
            <fieldset disabled={requests.disabled || !cohort} className={styles.fields}>
              <p>대상 기수 {cohort ? `${cohort.ordinal}기` : '등록된 기수 없음'}</p>
              <label>
                지원자 CSV{' '}
                <input
                  type="file"
                  name="csv"
                  accept=".csv,text/csv"
                  required
                  onChange={(event) => setCsvDirty(Boolean(event.target.files?.length))}
                />
              </label>
              <div className={styles.buttons}>
                <a
                  className={styles.secondary}
                  download="admission-applicants-sample.csv"
                  href={`data:text/csv;charset=utf-8,${encodeURIComponent(sampleApplicantCsv)}`}
                >
                  샘플 CSV 다운로드
                </a>
                <code className={styles.muted}>name,email,position</code>
              </div>
              <div className={styles.buttons}>
                <button type="submit" className={styles.primary}>
                  지원자 일괄 등록
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      </div>
      <AdmissionsApplicantListCard cohort={cohort} events={events} requests={requests} refreshVersion={listVersion} />
    </>
  );
}
