'use client';

import { useEffect, useState } from 'react';

import {
  SLACK_RECEIPT_CHECK_WINDOW_MS,
  type SlackNotice,
  type SlackNoticeTarget,
  type StandaloneNotice,
  type WeeklyNotice,
} from '@/lib/cms/slack-notice-contract';

export type ReceiptCandidate = Pick<
  WeeklyNotice,
  'state' | 'scheduled_at' | 'delivery_ref' | 'cohort_id' | 'week' | 'revision'
>;

type DeliveryCandidate = Pick<SlackNotice, 'state' | 'scheduled_at' | 'delivery_ref' | 'revision'>;

export function useNoticeClock(enabled: boolean, initialNow?: number) {
  const [now, setNow] = useState(() => initialNow ?? Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return Math.max(initialNow ?? 0, now);
}

const checkInterval = 30_000;

export function useWeeklyNoticeReceipt(
  notice: ReceiptCandidate | null | undefined,
  now: number,
  onConfirmed?: (notice: WeeklyNotice) => void,
) {
  return useNoticeReceipt<WeeklyNotice>(
    notice,
    notice ? { cohortId: notice.cohort_id, week: notice.week } : undefined,
    now,
    onConfirmed,
  );
}

export function useStandaloneNoticeReceipt(
  notice: StandaloneNotice | undefined,
  now: number,
  onConfirmed: (notice: StandaloneNotice) => void,
) {
  useNoticeReceipt(notice, notice ? { cohortId: notice.cohort_id, noticeId: notice.id } : undefined, now, onConfirmed);
}

function useNoticeReceipt<T extends SlackNotice>(
  notice: DeliveryCandidate | null | undefined,
  target: SlackNoticeTarget | undefined,
  now: number,
  onConfirmed?: (notice: T) => void,
) {
  const [confirmed, setConfirmed] = useState<{ key: string; notice: T }>();
  const key = target ? JSON.stringify(target) : undefined;
  const revision = notice?.revision;
  const deliveryRef = notice?.delivery_ref;
  const reservationKey = JSON.stringify([key, revision, deliveryRef]);
  const endpoint =
    target && 'noticeId' in target ? '/api/admin/standalone-notices/delivery' : '/api/admin/weekly-notices/delivery';
  const scheduledAt = notice?.scheduled_at ? Date.parse(notice.scheduled_at) : NaN;
  const receipt = confirmed?.key === reservationKey ? confirmed.notice : undefined;
  const due =
    Boolean(deliveryRef) &&
    notice?.state === 'scheduled' &&
    scheduledAt <= now &&
    now - scheduledAt < SLACK_RECEIPT_CHECK_WINDOW_MS &&
    !receipt;

  useEffect(() => {
    if (!due || !key || revision === undefined) return;
    const targetKey = key;
    const expectedRevision = revision;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      let delay = checkInterval;
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: targetKey,
          signal: controller.signal,
        });
        if ([403, 415, 422].includes(response.status)) return;
        const retrySeconds = Number(response.headers.get('Retry-After'));
        if (Number.isFinite(retrySeconds) && retrySeconds > 0)
          delay = Math.max(checkInterval, Math.min(3_600_000, retrySeconds * 1000));
        if (response.ok) {
          const { notice: updated } = (await response.json()) as { notice: T | null };
          if (updated?.state === 'sent' && updated.revision > expectedRevision && updated.slack_ts && updated.sent_at) {
            if (!controller.signal.aborted) {
              if (onConfirmed) onConfirmed(updated);
              else setConfirmed({ key: reservationKey, notice: updated });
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
  }, [endpoint, key, due, onConfirmed, reservationKey, revision]);

  return receipt;
}
