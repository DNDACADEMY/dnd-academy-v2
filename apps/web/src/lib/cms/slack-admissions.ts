import 'server-only';
import type { SlackAdmissionSettings } from './slack-admissions-contract';
import { listSlackChannels, postSlackMessage, SlackBotError } from './slack-bot';
import { rpc } from './supabase';

type Snapshot = {
  designer_count: number | null;
  backend_count: number | null;
  frontend_count: number | null;
  android_count: number | null;
  ios_count: number | null;
  react_native_count: number | null;
  flutter_count: number | null;
  unclassified_count: number | null;
};

type Delivery = {
  id: number;
  attemptId: string;
  kind: 'summary' | 'delayed' | 'recovered';
  channelId: string;
  cohort: number;
  eventAt: string;
  startsToday: boolean;
  snapshotHour: string | null;
  snapshot: Snapshot | null;
  baseline: Snapshot | null;
};

const roles = {
  designer_count: '디자이너',
  backend_count: '백엔드',
  frontend_count: '프론트엔드',
  android_count: 'Android',
  ios_count: 'iOS',
  react_native_count: 'React Native',
  flutter_count: 'Flutter',
  unclassified_count: '미분류',
} as const satisfies Record<keyof Snapshot, string>;

const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });

function adminLink() {
  const host =
    process.env.VERCEL_ENV === 'production' ? 'dnd.ac' : (process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL);
  return host && /^[a-z0-9.-]+$/i.test(host)
    ? `<https://${host}/admin?section=admissions&tab=counts|접수 현황 열기>`
    : null;
}

function sum(snapshot: Snapshot) {
  return (Object.keys(roles) as (keyof Snapshot)[]).reduce((total, role) => total + (snapshot[role] ?? 0), 0);
}

function formatAlert(delivery: Delivery) {
  const lines = [`*DND ${delivery.cohort}기*`];
  const snapshotTime = delivery.snapshotHour ? `${kst.format(new Date(delivery.snapshotHour))} KST` : '기록 없음';
  if (delivery.kind === 'delayed') {
    lines.push(
      '접수 집계 지연',
      `대상 정각 ${kst.format(new Date(delivery.eventAt))} KST`,
      `마지막 정상 집계 ${snapshotTime}`,
    );
  } else if (delivery.kind === 'recovered') {
    lines.push('접수 집계 복구', `정상 집계 ${snapshotTime}`);
  } else if (!delivery.snapshot) {
    lines.push('모집 현황 요약', '저장된 정상 집계가 없습니다.');
  } else {
    const total = sum(delivery.snapshot);
    const current = delivery.snapshotHour && Date.parse(delivery.snapshotHour) >= Date.parse(delivery.eventAt);
    const baseline = delivery.baseline ? sum(delivery.baseline) : delivery.startsToday ? 0 : null;
    lines.push('모집 현황 요약', `전체 누적 ${total}건`);
    if (current && baseline !== null) {
      const change = total - baseline;
      lines.push(`오늘 순증 ${change >= 0 ? '+' : ''}${change}건`);
    } else {
      lines.push('오늘 순증 비교에 필요한 집계가 없습니다.');
    }
    const snapshot = delivery.snapshot;
    lines.push(
      (Object.keys(roles) as (keyof Snapshot)[])
        .filter((role) => snapshot[role] !== null)
        .map((role) => `${roles[role]} ${snapshot[role]}건`)
        .join(' · '),
      `마지막 정상 집계 ${snapshotTime}`,
    );
  }
  return [...lines, adminLink()].filter(Boolean).join('\n');
}

export function readSlackAdmissionSettings(actor: string) {
  return rpc<SlackAdmissionSettings>('read_slack_admissions_settings', { actor });
}

export async function deliverSlackAdmissionAlerts() {
  await rpc('plan_slack_admissions_alerts');
  let channelIds: Set<string> | undefined;
  for (let index = 0; index < 4; index += 1) {
    const delivery = await rpc<Delivery | null>('claim_slack_admissions_alert');
    if (!delivery) break;
    const attempt = { delivery_id: delivery.id, selected_attempt: delivery.attemptId };
    let ts: string;
    try {
      channelIds ??= new Set((await listSlackChannels()).map(({ id }) => id));
      if (!channelIds.has(delivery.channelId)) throw new SlackBotError('channel_unavailable');
      ts = await postSlackMessage(delivery.channelId, formatAlert(delivery));
    } catch (reason) {
      const error = reason instanceof SlackBotError ? reason : new SlackBotError('unexpected', undefined, true);
      await rpc('finish_slack_admissions_alert', {
        ...attempt,
        outcome: error.retryAfter ? 'pending' : error.uncertain ? 'unknown' : 'failed',
        message_ts: null,
        failure_code: error.code,
        retry_seconds: error.retryAfter ?? null,
      });
      // Slack applies the rate limit to the method. Leave the rest for a later run.
      if (error.retryAfter) break;
      continue;
    }
    await rpc('finish_slack_admissions_alert', { ...attempt, outcome: 'sent', message_ts: ts, failure_code: null });
  }
}
