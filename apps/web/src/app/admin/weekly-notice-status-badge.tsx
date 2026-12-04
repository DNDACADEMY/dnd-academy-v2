'use client';

import { type ReceiptCandidate, useNoticeClock, useWeeklyNoticeReceipt } from './use-slack-notice-receipt';
import { weeklyNoticeStatus } from './weekly-notice-status';

import styles from './styles.module.scss';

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
