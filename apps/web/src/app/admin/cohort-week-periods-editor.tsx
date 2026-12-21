'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { z } from 'zod';

import type { WeeklyPeriod } from '@/lib/cms/slack-notice-contract';

import { EditorActionBar, editorStatuses } from './editor-action-bar';

import styles from './styles.module.scss';
import noticeStyles from './weekly-notices.module.scss';

function dateOffset(day: string, offset: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export default function CohortWeekPeriodsEditor({
  ordinal,
  initial,
  busy,
  onSave,
  onClose,
}: {
  ordinal: number;
  initial: WeeklyPeriod[];
  busy: boolean;
  onSave: (periods: WeeklyPeriod[]) => Promise<void>;
  onClose: () => void;
}) {
  const [includeWeekZero, setIncludeWeekZero] = useState(initial.some((row) => row.week === 0));
  const [start, setStart] = useState(initial.find((row) => row.week === 1)?.starts_on ?? initial[0]?.starts_on ?? '');
  const [count, setCount] = useState(initial.filter((row) => row.week >= 1).length || 8);
  const [rows, setRows] = useState(initial);
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const canGenerate = z.iso.date().safeParse(start).success && Number.isInteger(count) && count >= 1 && count <= 52;
  const [error, setError] = useState('');

  function generate() {
    if (!canGenerate) return;
    const base = Array.from({ length: count }, (_, index) => ({
      week: index + 1,
      starts_on: dateOffset(start, index * 7),
      ends_on: dateOffset(start, index * 7 + 6),
    }));
    setRows(
      includeWeekZero ? [{ week: 0, starts_on: dateOffset(start, -7), ends_on: dateOffset(start, -1) }, ...base] : base,
    );
    setError('');
  }

  function toggleWeekZero(checked: boolean) {
    setIncludeWeekZero(checked);
    setError('');
    setRows((current) => {
      if (!current.length) return current;
      if (checked) {
        if (current.some((row) => row.week === 0)) return current;
        const first = current[0];
        return [
          { week: 0, starts_on: dateOffset(first.starts_on, -7), ends_on: dateOffset(first.starts_on, -1) },
          ...current,
        ];
      }
      return current.filter((row) => row.week !== 0);
    });
  }

  function changeDate(week: number, field: 'starts_on' | 'ends_on', value: string) {
    setRows((current) => current.map((row) => (row.week === week ? { ...row, [field]: value } : row)));
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '활동 기간을 저장하지 못했습니다.');
    }
  }

  function close() {
    dialog.current?.close();
    onClose();
  }

  function requestClose() {
    if (busy) return;
    if (!dirty || window.confirm('저장하지 않은 활동 기간이 있습니다. 설정을 닫을까요?')) close();
  }

  return (
    <dialog
      className={noticeStyles.periodDialog}
      aria-labelledby={headingId}
      ref={(element) => {
        dialog.current = element;
        if (element && !element.open) element.showModal();
      }}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <div className={noticeStyles.dialogHeading}>
        <h2 id={headingId}>{ordinal}기 활동 기간 설정</h2>
        <button type="button" disabled={busy} onClick={requestClose}>
          닫기
        </button>
      </div>
      <form className={styles.form} onSubmit={save}>
        <p className={styles.muted}>
          첫 시작일과 주차 수로 7일씩 채운 뒤, 각 주차의 날짜를 조정할 수 있습니다. 날짜는 한국시간 기준입니다.
        </p>
        <fieldset className={`${styles.fields} ${styles.editorBody}`} disabled={busy}>
          <div className={styles.buttons}>
            <label>
              활동 시작일 (1주차)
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
            <label>
              <input
                type="checkbox"
                checked={includeWeekZero}
                onChange={(event) => toggleWeekZero(event.target.checked)}
              />
              0주차(사전 준비) 포함
            </label>
            <button type="button" disabled={!canGenerate} onClick={generate}>
              7일씩 채우기
            </button>
          </div>
          {rows.length > 0 && (
            <div className={noticeStyles.periodTable}>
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
            </div>
          )}
        </fieldset>
        <EditorActionBar
          status={
            busy
              ? editorStatuses.busy
              : dirty
                ? editorStatuses.dirty
                : { label: rows.length ? `${rows.length}주 저장됨` : '활동 기간 미등록', tone: 'neutral' }
          }
          feedback={error ? { message: error, error: true } : undefined}
        >
          <button type="submit" className={styles.primary} disabled={busy || !rows.length || !dirty}>
            활동 기간 저장
          </button>
        </EditorActionBar>
      </form>
    </dialog>
  );
}
