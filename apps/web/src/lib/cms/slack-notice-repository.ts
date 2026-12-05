import 'server-only';
import type { z } from 'zod';

import type {
  NoticeDeliveryAction,
  NoticeDeliveryOutcome,
  SlackNotice,
  SlackNoticeTarget,
  StandaloneNotice,
  StandaloneNoticeRequest,
  WeeklyNotice,
  WeeklyNoticeRequest,
  WeeklyPeriod,
  weeklyPeriodsRequest,
} from './slack-notice-contract';
import { database, rpc } from './supabase';

const noticeDetails = 'cohort_id,channel_id,title,body,revision,state,slack_ts,sent_at,scheduled_at,slack_scheduled_id';
const weeklyColumns = `week,${noticeDetails}`;
const standaloneColumns = `id,created_at,${noticeDetails}`;
const periodColumns = 'week,starts_on,ends_on';

type Notice = WeeklyNotice | StandaloneNotice;
type Draft = Extract<WeeklyNoticeRequest | StandaloneNoticeRequest, { action: 'save' }>;
function noticeKey(target: SlackNoticeTarget) {
  return 'week' in target
    ? { target_cohort: target.cohortId, target_week: target.week }
    : { target_cohort: target.cohortId, target_id: target.noticeId };
}

function noticeQuery<Columns extends string>(
  db: ReturnType<typeof database>,
  target: SlackNoticeTarget,
  columns: Columns,
) {
  const table = 'week' in target ? 'weekly_slack_notices' : 'standalone_slack_notices';
  const query = db.from(table).select(columns).eq('cohort_id', target.cohortId);
  return 'week' in target ? query.eq('week', target.week) : query.eq('id', target.noticeId);
}

export async function readWeeklyNoticeWorkspace(selected: number) {
  const db = database();
  const cohorts = await db.from('cohorts').select('id,ordinal').order('ordinal', { ascending: false });
  if (cohorts.error) return { error: 'cohorts' } as const;
  // Legacy callers may omit the id or pass an id that no longer exists.
  const cohort = cohorts.data.find(({ id }) => id === selected) ?? cohorts.data[0];
  const [notices, periods] = await Promise.all([
    cohort
      ? db.from('weekly_slack_notices').select(`${weeklyColumns},delivery_ref`).eq('cohort_id', cohort.id).order('week')
      : { data: [], error: null },
    cohort
      ? db.from('cohort_week_periods').select(periodColumns).eq('cohort_id', cohort.id).order('week')
      : { data: [], error: null },
  ]);
  if (notices.error || periods.error) return { error: 'workspace' } as const;
  return { cohorts: cohorts.data, notices: notices.data as WeeklyNotice[], periods: periods.data as WeeklyPeriod[] };
}

export async function readStandaloneNoticeWorkspace(cohortId: number) {
  const db = database();
  const [cohort, notices] = await Promise.all([
    db.from('cohorts').select('id,ordinal').eq('id', cohortId).maybeSingle(),
    db
      .from('standalone_slack_notices')
      .select(`${standaloneColumns},delivery_ref`)
      .eq('cohort_id', cohortId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  ]);
  if (cohort.error || notices.error) throw cohort.error ?? notices.error;
  return cohort.data ? { cohort: cohort.data, notices: notices.data as StandaloneNotice[] } : null;
}

export async function readNoticeForDelivery(target: SlackNoticeTarget) {
  const db = database();
  const [notice, cohort, period] = await Promise.all([
    noticeQuery(db, target, 'channel_id,revision,state,scheduled_at').maybeSingle(),
    db.from('cohorts').select('ordinal').eq('id', target.cohortId).maybeSingle(),
    'week' in target
      ? db
          .from('cohort_week_periods')
          .select(periodColumns)
          .eq('cohort_id', target.cohortId)
          .eq('week', target.week)
          .maybeSingle()
      : { data: null, error: null },
  ]);
  if (notice.error || cohort.error || period.error) throw notice.error ?? cohort.error ?? period.error;
  if (!notice.data || !cohort.data) return null;
  return {
    notice: notice.data as Pick<SlackNotice, 'channel_id' | 'revision' | 'state' | 'scheduled_at'>,
    ordinal: cohort.data.ordinal as number,
    period: (period.data as WeeklyPeriod | null) ?? undefined,
  };
}

export function saveNoticeDraft(actor: string, input: Draft) {
  return rpc<Notice>('week' in input ? 'save_weekly_slack_notice' : 'save_standalone_slack_notice', {
    ...noticeKey(input),
    actor,
    expected_revision: input.revision,
    target_channel: input.channelId,
    next_title: input.title,
    next_body: input.body,
  });
}

export function saveNoticePeriods(actor: string, input: z.infer<typeof weeklyPeriodsRequest>) {
  return rpc<WeeklyPeriod[]>('save_cohort_week_periods', {
    actor,
    target_cohort: input.cohortId,
    expected_periods: input.expected,
    next_periods: input.periods,
  });
}

export function claimNoticeDelivery(
  target: SlackNoticeTarget,
  actor: string,
  action: NoticeDeliveryAction,
  revision: number,
  channelId: string,
  requestedAt: string | null,
) {
  const args = { ...noticeKey(target), actor, expected_revision: revision, target_channel: channelId };
  if ('noticeId' in target) {
    return rpc<StandaloneNotice>('claim_standalone_slack_notice', {
      ...args,
      delivery_action: action,
      requested_at: requestedAt,
    });
  }
  if (action === 'send') return rpc<WeeklyNotice>('claim_weekly_slack_notice', args);
  return rpc<WeeklyNotice>(
    action === 'schedule' ? 'claim_tracked_weekly_notice_reservation' : 'claim_weekly_notice_reservation',
    { ...args, requested_at: requestedAt },
  );
}

export function finishNoticeDelivery(
  target: SlackNoticeTarget,
  action: NoticeDeliveryAction,
  revision: number,
  result: NoticeDeliveryOutcome,
) {
  const args = { ...noticeKey(target), expected_revision: revision, outcome: result.outcome };
  if ('noticeId' in target)
    return rpc<StandaloneNotice>('finish_standalone_slack_notice', { ...args, slack_result: result.slackId });
  if (action === 'send')
    return rpc<WeeklyNotice>('finish_weekly_slack_notice', { ...args, message_ts: result.slackId });
  return rpc<WeeklyNotice>('finish_weekly_notice_reservation', { ...args, reservation_id: result.slackId });
}

export function claimNoticeReceiptCheck(target: SlackNoticeTarget) {
  const procedure = 'week' in target ? 'claim_weekly_notice_receipt_check' : 'claim_standalone_notice_receipt_check';
  return rpc<Notice | null>(procedure, noticeKey(target));
}

export async function listDueNoticeReceipts(limit: number): Promise<SlackNoticeTarget[]> {
  const rows = await rpc<{ cohort_id: number; week: number | null; notice_id: string | null }[]>(
    'due_slack_notice_receipt_targets',
    { batch_size: limit },
  );
  return rows.flatMap(({ cohort_id: cohortId, week, notice_id: noticeId }): SlackNoticeTarget[] =>
    week !== null ? [{ cohortId, week }] : noticeId ? [{ cohortId, noticeId }] : [],
  );
}

export function recordNoticeReceipt(target: SlackNoticeTarget, revision: number, ref: string, ts: string) {
  const procedure = 'week' in target ? 'record_weekly_notice_receipt' : 'record_standalone_notice_receipt';
  return rpc<Notice | null>(procedure, {
    ...noticeKey(target),
    expected_revision: revision,
    expected_ref: ref,
    message_ts: ts,
  });
}

export async function readSentNotice(target: SlackNoticeTarget) {
  const db = database();
  const { data, error } =
    'week' in target
      ? await noticeQuery(db, target, weeklyColumns).eq('state', 'sent').maybeSingle()
      : await noticeQuery(db, target, standaloneColumns).eq('state', 'sent').maybeSingle();
  if (error) throw error;
  return data as Notice | null;
}
