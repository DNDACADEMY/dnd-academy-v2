import { SLACK_RECEIPT_CHECK_WINDOW_MS, type WeeklyNotice } from '@/lib/cms/slack-notice-contract';

export type NoticeDelivery = Pick<WeeklyNotice, 'state' | 'scheduled_at'>;

const states = {
  draft: { label: '초안', tone: 'warning' },
  sending: { label: '처리 중', tone: 'info' },
  sent: { label: '발송 완료', tone: 'success' },
  failed: { label: '발송 실패', tone: 'danger' },
  unknown: { label: '상태 확인 필요', tone: 'warning' },
  scheduling: { label: '처리 중', tone: 'info' },
  cancelling: { label: '처리 중', tone: 'info' },
} as const;

const scheduledDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function weeklyNoticeStatus(notice: NoticeDelivery | null | undefined, now: number) {
  if (!notice) return { label: '작성 전', tone: 'neutral' } as const;
  if (notice.state !== 'scheduled') return states[notice.state];
  const scheduledAt = notice.scheduled_at ? Date.parse(notice.scheduled_at) : NaN;
  if (now - scheduledAt >= SLACK_RECEIPT_CHECK_WINDOW_MS) return states.unknown;
  if (scheduledAt <= now) return { label: '예약 시각 경과 (Slack 확인)', tone: 'warning' } as const;
  if (!Number.isFinite(scheduledAt)) return { label: '예약 시각 확인 필요', tone: 'warning' } as const;
  return { label: `예약됨 · ${scheduledDate.format(scheduledAt).replace(',', '')}`, tone: 'info' } as const;
}
