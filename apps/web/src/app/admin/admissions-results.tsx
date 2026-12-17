import { useState } from 'react';

import { type AdmissionsState, positions, statuses } from '@/lib/cms/admissions-contract';

import { findAdmissionResult, readAdmissionResult } from './admissions-api';
import { AdmissionIdentityFields, positionLabels } from './admissions-fields';
import { parseResultCsv } from './parse-result-csv';
import type { AdmissionsRequests } from './use-admissions-requests';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

const sampleCsv = '\uFEFFname,email,status\r\n테스트,test@example.com,PASSED\r\n';
const statusLabels = { NONE: '미정', PASSED: '합격', FAILED: '불합격', WAITLISTED: '예비 합격' };

export function AdmissionsResults({
  selectedEvent,
  requests,
  resetVersion,
}: {
  selectedEvent?: AdmissionsState['events'][number];
  requests: AdmissionsRequests;
  resetVersion: number;
}) {
  const eventId = selectedEvent?.id ?? 0;
  const [selection, setSelection] = useState<{ resetVersion: number; match?: AdmissionsState['match'] }>({
    resetVersion,
  });
  const match = selection.resetVersion === resetVersion ? selection.match : undefined;
  const savingDisabled = requests.disabled;
  const [resultDraft, setResultDraft] = useState<number>();
  const [csvDraft, setCsvDraft] = useState<number>();
  useUnsavedChanges((Boolean(match) && resultDraft === resetVersion) || csvDraft === resetVersion);

  function setMatch(match: AdmissionsState['match'] | undefined) {
    setSelection({ resetVersion, match });
  }

  const refreshSelectedResult = match ? async () => setMatch(await readAdmissionResult(eventId, match.id)) : undefined;

  return selectedEvent ? (
    <div className={styles.admissionsGrid}>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <h2>개별 결과</h2>
          <p>이름과 이메일로 지원자를 찾고 결과를 수정하세요.</p>
        </div>
        <form
          method="post"
          className={styles.form}
          onSubmit={async (event) => {
            const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const identity = { name: String(data.get('name')), email: String(data.get('email')) };
            if (button?.value === 'save') {
              const status = statuses.find((value) => value === data.get('status'));
              if (
                status &&
                (await requests.save(
                  { action: 'results', eventId, rows: [{ ...identity, status }] },
                  refreshSelectedResult,
                ))
              )
                setResultDraft(undefined);
            } else {
              void requests.run(async () => setMatch(await findAdmissionResult(eventId, identity)));
            }
          }}
        >
          <fieldset className={styles.fields} disabled={savingDisabled}>
            <div
              className={styles.grid}
              onChange={() => {
                setMatch(undefined);
                setResultDraft(undefined);
              }}
            >
              <AdmissionIdentityFields />
            </div>
            <div className={styles.buttons}>
              <button type="submit" value="search" className={styles.primary}>
                개별 결과 조회
              </button>
            </div>
            {match === null && (
              <p className={styles.empty} role="status">
                일치하는 지원자가 없습니다.
              </p>
            )}
            {match && (
              <div className={styles.resultBox}>
                <div>
                  <span className={styles.muted}>{positionLabels[match.position] ?? match.position}</span>
                  <strong>{match.status ? statusLabels[match.status] : '결과 미등록'}</strong>
                </div>
                <label>
                  새 결과{' '}
                  <select
                    name="status"
                    key={`${match.id}:${match.status}`}
                    defaultValue={match.status ?? 'NONE'}
                    onChange={(event) =>
                      setResultDraft(event.target.value === (match.status ?? 'NONE') ? undefined : resetVersion)
                    }
                  >
                    {statuses.map((status) => (
                      <option key={status} value={status}>
                        {statusLabels[status]}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" value="save" className={styles.primary}>
                  개별 결과 저장
                </button>
              </div>
            )}
          </fieldset>
        </form>
      </section>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <h2>결과 CSV 일괄 반영</h2>
          <p>
            선택한 발표 이벤트에 적용됩니다. 직군을 선택하면 명단에 없는 지원자도 해당 직군으로 함께 등록됩니다. 파일은
            최대 1 MiB, 1,000행까지 올릴 수 있습니다.
          </p>
        </div>
        <form
          key={resetVersion}
          method="post"
          className={styles.form}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const formData = new FormData(form);
            const file = formData.get('csv');
            const selectedPosition = positions.find((value) => value === formData.get('position'));
            const saved = await requests.save(async () => {
              if (!(file instanceof File) || !file.size || file.size > 1024 * 1024)
                throw new Error('1 MiB 이하 결과 CSV를 선택해 주세요.');
              const rows = parseResultCsv(await file.text());
              const confirmMessage = selectedPosition
                ? `${selectedEvent.name}에 ${positionLabels[selectedPosition]} 결과 ${rows.length}건을 반영할까요? (명단에 없는 지원자는 해당 직군으로 함께 등록됩니다.)`
                : `${selectedEvent.name}에 결과 ${rows.length}건을 반영할까요?`;
              if (window.confirm(confirmMessage)) {
                return {
                  action: 'results',
                  eventId,
                  ...(selectedPosition ? { position: selectedPosition } : {}),
                  rows,
                };
              }
            }, refreshSelectedResult);
            if (saved) {
              form.reset();
              setCsvDraft(undefined);
            }
          }}
        >
          <fieldset disabled={savingDisabled} className={styles.fields}>
            <label>
              대상 직군{' '}
              <select name="position" defaultValue="">
                <option value="">전체 직군 (기존 지원자만)</option>
                {positions.map((position) => (
                  <option key={position} value={position}>
                    {positionLabels[position]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              결과 CSV{' '}
              <input
                type="file"
                name="csv"
                accept=".csv,text/csv"
                required
                onChange={(event) => setCsvDraft(event.target.files?.length ? resetVersion : undefined)}
              />
            </label>
            <div className={styles.buttons}>
              <a
                className={styles.secondary}
                download="admission-results-sample.csv"
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv)}`}
              >
                샘플 CSV 다운로드
              </a>
              <code className={styles.muted}>name,email,status 또는 이름,이메일,결과</code>
            </div>
            <div className={styles.buttons}>
              <button type="submit">일괄 결과 반영</button>
            </div>
          </fieldset>
        </form>
      </section>
    </div>
  ) : (
    <p className={styles.empty}>발표 이벤트를 선택하면 결과를 조회하고 반영할 수 있습니다.</p>
  );
}
