'use client';

import { useEffect, useState } from 'react';

import { type ReceiptCandidate, useWeeklyNoticeReceipt } from './use-weekly-notice-receipt';
import { weeklyNoticeStatus } from './weekly-notice-status';

import styles from './styles.module.scss';

export function useNoticeClock(enabled: boolean, initialNow?: number) {
  const [now, setNow] = useState(() => initialNow ?? Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return Math.max(initialNow ?? 0, now);
}

export function WeeklyNoticeStatusBadge({
  notice,
  initialNow,
}: {
  notice: ReceiptCandidate | null;
  initialNow: number;
}) {
  const now = useNoticeClock(notice?.state === 'scheduled', initialNow);
  const confirmed = useWeeklyNoticeReceipt(notice, now);
  const status = weeklyNoticeStatus(confirmed ?? notice, now);
  return (
    <span className={styles.pill} data-tone={status.tone}>
      {status.label}
    </span>
  );
}
