import { weeklyNoticeStatus } from './weekly-notice-status';

const now = Date.parse('2026-12-04T00:05:00+09:00');

it('distinguishes an elapsed reservation from a stored sent state', () => {
  const scheduled_at = '2026-12-03T15:04:00Z';
  expect(weeklyNoticeStatus({ state: 'scheduled', scheduled_at }, now)).toEqual({
    label: '예약 시각 경과 (Slack 확인)',
    tone: 'warning',
  });
  expect(weeklyNoticeStatus({ state: 'sent', scheduled_at }, now)).toEqual({ label: '발송 완료', tone: 'success' });
});

it('formats upcoming reservations in KST and changes state at the scheduled instant', () => {
  const scheduled_at = '2026-12-03T15:15:00Z';
  expect(weeklyNoticeStatus({ state: 'scheduled', scheduled_at }, now).label).toBe('예약됨 · 12/04 00:15');
  expect(weeklyNoticeStatus({ state: 'scheduled', scheduled_at }, Date.parse(scheduled_at)).label).toBe(
    '예약 시각 경과 (Slack 확인)',
  );
});

it.each([
  ['draft', '초안'],
  ['failed', '발송 실패'],
  ['unknown', '상태 확인 필요'],
  ['sending', '처리 중'],
  ['scheduling', '처리 중'],
  ['cancelling', '처리 중'],
] as const)('shows the saved %s state', (state, label) => {
  expect(weeklyNoticeStatus({ state, scheduled_at: null }, now).label).toBe(label);
});

it('shows a reservation whose automatic receipt check window has closed as needing review', () => {
  const scheduled_at = '2026-12-02T15:04:00Z';
  expect(weeklyNoticeStatus({ state: 'scheduled', scheduled_at }, now)).toEqual({
    label: '상태 확인 필요',
    tone: 'warning',
  });
});
