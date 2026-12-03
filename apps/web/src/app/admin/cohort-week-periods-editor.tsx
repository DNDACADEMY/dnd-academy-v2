'use client';

import { type FormEvent, useState } from 'react';

import type { WeeklyPeriod } from '@/lib/cms/weekly-slack-notices-contract';

import styles from './styles.module.scss';

function dateOffset(day: string, offset: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export default function CohortWeekPeriodsEditor({
  initial,
  busy,
  onSave,
}: {
  initial: WeeklyPeriod[];
  busy: boolean;
  onSave: (periods: WeeklyPeriod[]) => Promise<void>;
}) {
  const [start, setStart] = useState(initial[0]?.starts_on ?? '');
  const [count, setCount] = useState(initial.length || 8);
  const [rows, setRows] = useState(initial);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function generate() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isInteger(count) || count < 1 || count > 52) return;
    setRows(
      Array.from({ length: count }, (_, index) => ({
        week: index + 1,
        starts_on: dateOffset(start, index * 7),
        ends_on: dateOffset(start, index * 7 + 6),
      })),
    );
    setMessage('');
    setError('');
  }

  function changeDate(week: number, field: 'starts_on' | 'ends_on', value: string) {
    setRows((current) => current.map((row) => (row.week === week ? { ...row, [field]: value } : row)));
    setMessage('');
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setError('');
    if (
      rows.some(
        (row, index) =>
          !row.starts_on ||
          !row.ends_on ||
          row.ends_on < row.starts_on ||
          (index > 0 && row.starts_on <= rows[index - 1].ends_on),
      )
    ) {
      setError('시작일과 종료일 순서를 확인해 주세요. 주차별 기간은 서로 겹칠 수 없습니다.');
      return;
    }
    try {
      await onSave(rows);
      setMessage('주차별 활동 기간을 저장했습니다.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '활동 기간을 저장하지 못했습니다.');
    }
  }

  return (
    <details className={styles.card}>
      <summary>
        <strong>주차별 활동 기간 설정</strong> · {initial.length ? `${initial.length}주차 설정됨` : '미설정'}
      </summary>
      <form className={styles.form} onSubmit={save}>
        <p className={styles.muted}>
          첫 시작일과 주차 수로 7일씩 채운 뒤, 각 주차의 날짜를 조정할 수 있습니다. 날짜는 한국시간 기준입니다.
        </p>
        <fieldset className={styles.fields} disabled={busy}>
          <div className={styles.buttons}>
            <label>
              1주차 시작일
              <input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
            </label>
            <label>
              활동 주차 수
              <input
                type="number"
                value={count || ''}
                min={1}
                max={52}
                onChange={(event) => setCount(Number(event.target.value))}
              />
            </label>
            <button
              type="button"
              className={styles.quiet}
              disabled={!start || count < 1 || count > 52}
              onClick={generate}
            >
              7일씩 채우기
            </button>
          </div>
          {rows.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">주차</th>
                  <th scope="col">시작일</th>
                  <th scope="col">종료일</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.week}>
                    <th scope="row">{row.week}주차</th>
                    <td>
                      <input
                        type="date"
                        aria-label={`${row.week}주차 시작일`}
                        required
                        value={row.starts_on}
                        onChange={(e) => changeDate(row.week, 'starts_on', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="date"
                        aria-label={`${row.week}주차 종료일`}
                        required
                        value={row.ends_on}
                        onChange={(e) => changeDate(row.week, 'ends_on', e.target.value)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className={styles.buttons}>
            <button type="submit" disabled={!rows.length || JSON.stringify(rows) === JSON.stringify(initial)}>
              활동 기간 저장
            </button>
          </div>
        </fieldset>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  );
}
