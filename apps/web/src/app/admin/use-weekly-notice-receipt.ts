'use client';

import { useEffect, useState } from 'react';

import type { WeeklyNotice } from '@/lib/cms/weekly-slack-notices-contract';

export type ReceiptCandidate = Pick<
  WeeklyNotice,
  'state' | 'scheduled_at' | 'delivery_ref' | 'cohort_id' | 'week' | 'revision'
>;

const checkInterval = 30_000;

export function useWeeklyNoticeReceipt(
  notice: ReceiptCandidate | null | undefined,
  now: number,
  onConfirmed?: (notice: WeeklyNotice) => void,
) {
  const [confirmed, setConfirmed] = useState<WeeklyNotice>();
  const scheduledAt = notice?.scheduled_at ? Date.parse(notice.scheduled_at) : NaN;
  const cohortId = notice?.cohort_id;
  const week = notice?.week;
  const revision = notice?.revision;
  const receipt =
    confirmed &&
    confirmed.cohort_id === cohortId &&
    confirmed.week === week &&
    revision !== undefined &&
    confirmed.revision >= revision
      ? confirmed
      : undefined;
  const due = Boolean(notice?.delivery_ref) && notice?.state === 'scheduled' && scheduledAt <= now && !receipt;

  useEffect(() => {
    if (!due || cohortId === undefined || week === undefined) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      let delay = checkInterval;
      try {
        const response = await fetch('/api/admin/weekly-notices/delivery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cohortId, week }),
          signal: controller.signal,
        });
        if ([403, 415, 422].includes(response.status)) return;
        const retrySeconds = Number(response.headers.get('Retry-After'));
        if (Number.isFinite(retrySeconds) && retrySeconds > 0)
          delay = Math.max(checkInterval, Math.min(3_600_000, retrySeconds * 1000));
        if (response.ok) {
          const { notice: updated } = (await response.json()) as { notice: WeeklyNotice | null };
          if (updated?.state === 'sent' && updated.slack_ts && updated.sent_at) {
            if (!controller.signal.aborted) {
              if (onConfirmed) onConfirmed(updated);
              else setConfirmed(updated);
            }
            return;
          }
        }
      } catch {
        // A failed read does not establish that a Slack message was delivered.
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void check(), delay);
    }

    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [cohortId, week, due, onConfirmed]);

  return receipt;
}
