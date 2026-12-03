import 'server-only';
import { applicationTracks, developerPositions } from './application-count-contract';
import type { SlackAdmissionSettings } from './slack-admissions-contract';
import { listSlackChannels, postSlackMessage, SlackBotError, type SlackMessage } from './slack-bot';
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
  channelId: string;
  cohort: number;
  eventAt: string;
  startsToday: boolean;
  snapshotHour: string | null;
  snapshot: Snapshot | null;
  baseline: Snapshot | null;
} & ({ kind: 'summary' } | { kind: 'delayed' | 'recovered' });

const frontendPositions = {
  frontend_count: developerPositions.frontend,
  android_count: developerPositions.android,
  ios_count: developerPositions.ios,
  react_native_count: developerPositions.reactNative,
  flutter_count: developerPositions.flutter,
} as const satisfies Partial<Record<keyof Snapshot, string>>;

const kst = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'medium',
  timeStyle: 'short',
  hourCycle: 'h23',
});
const countFormat = new Intl.NumberFormat('ko-KR');
const signedCountFormat = new Intl.NumberFormat('ko-KR', { signDisplay: 'always' });
function adminLink() {
  const host =
    process.env.VERCEL_ENV === 'production' ? 'dnd.ac' : (process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL);
  return host && /^[a-z0-9.-]+$/i.test(host)
    ? `<https://${host}/admin?section=admissions&tab=counts|관리자에서 접수 현황 보기 ↗>`
    : null;
}

function sum(snapshot: Snapshot) {
  return (
    (snapshot.designer_count ?? 0) +
    (snapshot.backend_count ?? 0) +
    frontendTotal(snapshot) +
    (snapshot.unclassified_count ?? 0)
  );
}

function frontendTotal(snapshot: Snapshot) {
  return (Object.keys(frontendPositions) as (keyof typeof frontendPositions)[]).reduce(
    (total, position) => total + (snapshot[position] ?? 0),
    0,
  );
}

type AlertField = { label: string; value: string };

function markdown(text: string) {
  return { type: 'mrkdwn' as const, text };
}

function fieldBlock(fields: AlertField[]) {
  return {
    type: 'section' as const,
    fields: fields.map(({ label, value }) => markdown(`*${label}*\n${value}`)),
  };
}

function formatKst(value: string) {
  return `${kst.format(new Date(value))} KST`;
}

function formatAlert(delivery: Extract<Delivery, { kind: 'summary' }>): SlackMessage {
  const title = `📊 모집 현황 요약 · DND ${delivery.cohort}기`;
  const blocks: SlackMessage['blocks'] = [{ type: 'header', text: { type: 'plain_text', text: title, emoji: true } }];
  const text = [title];
  const snapshotTime = delivery.snapshotHour ? formatKst(delivery.snapshotHour) : '기록 없음';

  if (!delivery.snapshot) {
    const description = '저장된 정상 집계가 없습니다.';
    blocks.push({ type: 'section', text: markdown(description) });
    text.push(description);
  } else {
    const total = sum(delivery.snapshot);
    const current = delivery.snapshotHour && Date.parse(delivery.snapshotHour) >= Date.parse(delivery.eventAt);
    const baseline = delivery.baseline ? sum(delivery.baseline) : delivery.startsToday ? 0 : null;
    const change =
      current && baseline !== null ? `${signedCountFormat.format(total - baseline)}건` : '비교할 집계 없음';
    const totals = [
      { label: '전체 누적', value: `${countFormat.format(total)}건` },
      { label: '오늘 순증', value: change },
    ];
    blocks.push(fieldBlock(totals));
    text.push(...totals.map(({ label, value }) => `${label} ${value}`));

    const snapshot = delivery.snapshot;
    const frontendBreakdown = (Object.keys(frontendPositions) as (keyof typeof frontendPositions)[]).flatMap(
      (position) => {
        const count = snapshot[position];
        return count === null ? [] : [`${frontendPositions[position]} ${countFormat.format(count)}건`];
      },
    );
    const counts = [
      { label: applicationTracks.designer, count: snapshot.designer_count },
      { label: applicationTracks.backend, count: snapshot.backend_count },
      { label: applicationTracks.frontend, count: frontendBreakdown.length ? frontendTotal(snapshot) : null },
      { label: '미분류', count: snapshot.unclassified_count },
    ].flatMap(({ label, count }) => (count === null ? [] : [{ label, value: `${countFormat.format(count)}건` }]));
    if (counts.length) {
      blocks.push({ type: 'divider' }, { type: 'section', text: markdown('*직군별 누적*') }, fieldBlock(counts));
      text.push('직군별 누적', ...counts.map(({ label, value }) => `${label} ${value}`));
    }
    if (frontendBreakdown.length) {
      const details = `${applicationTracks.frontend} 세부 · ${frontendBreakdown.join(' · ')}`;
      blocks.push({ type: 'context', elements: [markdown(details)] });
      text.push(details);
    }
    const lastSnapshot = `마지막 정상 집계 ${snapshotTime}`;
    blocks.push({ type: 'context', elements: [markdown(lastSnapshot)] });
    text.push(lastSnapshot);
  }

  const link = adminLink();
  if (link) {
    blocks.push({ type: 'context', elements: [markdown(link)] });
    text.push(link);
  }
  return { text: text.join('\n'), blocks };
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
    if (delivery.kind !== 'summary') {
      await rpc('finish_slack_admissions_alert', {
        ...attempt,
        outcome: 'failed',
        message_ts: null,
        failure_code: 'notification_retired',
      });
      continue;
    }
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
