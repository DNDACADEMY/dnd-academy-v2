'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { WeeklyPeriod } from '@/lib/cms/weekly-slack-notices-contract';

import { adminHref } from './admin-route';
import CohortWeekPeriodsEditor from './cohort-week-periods-editor';

import styles from './styles.module.scss';

export function CohortActivity({
  id,
  ordinal,
  initial,
  editable,
}: {
  id: number;
  ordinal: number;
  initial: WeeklyPeriod[];
  editable: boolean;
}) {
  const router = useRouter();
  const [periods, setPeriods] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function savePeriods(next: WeeklyPeriod[]) {
    setBusy(true);
    try {
      const response = await fetch('/api/admin/weekly-notices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save-periods', cohortId: id, expected: periods, periods: next }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? '활동 기간을 저장하지 못했습니다.');
      setPeriods(result.periods);
      setSaved(true);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="cohort-activity" className={styles.card}>
      <div className={styles.cardHeading}>
        <div>
          <h2 id="cohort-activity">활동 일정</h2>
          <p>
            {periods.length
              ? `${periods[0].starts_on} ~ ${periods.at(-1)?.ends_on} · ${periods.length}주 (KST)`
              : '활동 일정 미설정'}
          </p>
        </div>
        {editable && (
          <div className={styles.buttons}>
            <Link href={adminHref({ section: 'weekly-notices', tab: 'weekly', cohortNumber: ordinal })}>
              주차 공지 보기
            </Link>
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                setSaved(false);
              }}
            >
              활동 기간 설정
            </button>
          </div>
        )}
      </div>
      {saved && (
        <p role="status" className={styles.status}>
          활동 기간을 저장했습니다.
        </p>
      )}
      {periods.length > 0 && (
        <ol>
          {periods.map(({ week, starts_on, ends_on }) => (
            <li key={week}>
              {week}주차 · {starts_on} ~ {ends_on}
            </li>
          ))}
        </ol>
      )}
      {open && (
        <CohortWeekPeriodsEditor
          ordinal={ordinal}
          initial={periods}
          busy={busy}
          onSave={savePeriods}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
