import 'server-only';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { cmsDb, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { slackAdmissionsDeliveries, slackAdmissionsSettings } from './schema';
import type { SlackAdmissionSettings } from './slack-admissions-contract';
import { DatabaseError } from './supabase';

export type SlackAdmissionsSnapshot = {
  designer_count: number | null;
  backend_count: number | null;
  frontend_count: number | null;
  android_count: number | null;
  ios_count: number | null;
  react_native_count: number | null;
  flutter_count: number | null;
  unclassified_count: number | null;
};

export type SlackAdmissionsDeliveryClaim = {
  id: number;
  attemptId: string;
  channelId: string;
  cohort: number;
  eventAt: string;
  startsToday: boolean;
  snapshotHour: string | null;
  snapshot: SlackAdmissionsSnapshot | null;
  baseline: SlackAdmissionsSnapshot | null;
};

export async function readSlackAdmissionSettingsRecord(actor: string): Promise<SlackAdmissionSettings> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const [rules, deliveries] = await Promise.all([
        tx
          .select({
            rule: slackAdmissionsSettings.rule,
            channelId: slackAdmissionsSettings.channelId,
            enabled: slackAdmissionsSettings.enabled,
            sendAt: sql<string | null>`to_char(${slackAdmissionsSettings.sendAt}, 'HH24:MI')`,
          })
          .from(slackAdmissionsSettings)
          .orderBy(asc(slackAdmissionsSettings.rule)),
        tx
          .select({
            id: slackAdmissionsDeliveries.id,
            event: slackAdmissionsDeliveries.event,
            eventAt: slackAdmissionsDeliveries.eventAt,
            channelId: slackAdmissionsDeliveries.channelId,
            state: slackAdmissionsDeliveries.state,
            errorCode: slackAdmissionsDeliveries.errorCode,
          })
          .from(slackAdmissionsDeliveries)
          .orderBy(desc(slackAdmissionsDeliveries.id))
          .limit(10),
      ]);
      return {
        rules: rules as SlackAdmissionSettings['rules'],
        deliveries: deliveries as SlackAdmissionSettings['deliveries'],
      };
    }),
  );
}

export async function reserveSlackAdmissionsTest(actor: string, channelId: string): Promise<boolean> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx.execute(sql`
        insert into public.slack_admissions_test_limits(actor, next_at)
        values (${actor}::uuid, statement_timestamp() + interval '30 seconds')
        on conflict on constraint slack_admissions_test_limits_pkey
        do update set next_at = excluded.next_at
        where slack_admissions_test_limits.next_at <= statement_timestamp()
        returning actor
      `);
      if (!rows.length) return false;
      await recordAudit(tx, actor, 'slack-admissions.test', channelId);
      return true;
    }),
  );
}

export async function saveSlackAdmissionsSetting(input: {
  actor: string;
  rule: string;
  channelId: string;
  enabled: boolean;
  sendAt: string;
}) {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, input.actor, 'admissions');
      if (input.rule !== 'summary') throw new DatabaseError('22023');
      await tx.execute(sql`select pg_advisory_xact_lock(20261203, 400)`);
      const [{ saved_revision }] = (await tx.execute(sql`
        insert into public.slack_admissions_settings as current_setting(rule, channel_id, enabled, send_at)
        values (${input.rule}, ${input.channelId}, ${input.enabled}, ${input.sendAt}::time)
        on conflict(rule) do update set
          channel_id = excluded.channel_id,
          enabled = excluded.enabled,
          send_at = excluded.send_at,
          schedule_revision = current_setting.schedule_revision
            + case when current_setting.send_at is distinct from excluded.send_at then 1 else 0 end
        returning schedule_revision as saved_revision
      `)) as unknown as [{ saved_revision: string | number }];

      const retryJobs = (await tx.execute(sql`
        with cancelled as (
          update public.slack_admissions_deliveries
          set state = 'cancelled', error_code = case when ${input.enabled} then 'schedule_changed' else 'disabled' end
          where event = 'summary' and state = 'pending'
            and (not ${input.enabled} or schedule_revision <> ${Number(saved_revision)})
          returning id
        )
        select j.jobid from cancelled d join cron.job j on j.jobname = 'dnd-slack-admissions-retry-' || d.id
      `)) as unknown as { jobid: number }[];

      for (const job of retryJobs) {
        await tx.execute(sql`select cron.unschedule(${job.jobid})`);
      }

      await tx.execute(sql`select public.sync_slack_admissions_schedule()`);
      await recordAudit(tx, input.actor, 'slack-admissions.configure', input.rule);
    }),
  );
}

export async function claimSlackAdmissionsDelivery(deliveryId: number): Promise<SlackAdmissionsDeliveryClaim | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await tx
        .update(slackAdmissionsDeliveries)
        .set({ state: 'unknown', errorCode: 'send_interrupted' })
        .where(
          and(
            eq(slackAdmissionsDeliveries.state, 'sending'),
            sql`${slackAdmissionsDeliveries.availableAt} <= statement_timestamp()`,
          ),
        );
      const rows = (await tx.execute(sql`
        with candidate as (
          select id from public.slack_admissions_deliveries
          where id = ${deliveryId} and event = 'summary' and state = 'pending'
            and available_at <= statement_timestamp()
          for update skip locked
        ),
        claimed as (
          update public.slack_admissions_deliveries d
          set state = 'sending',
              attempts = d.attempts + 1,
              available_at = statement_timestamp() + interval '2 minutes',
              attempt_id = gen_random_uuid(),
              channel_id = s.channel_id
          from candidate, public.slack_admissions_settings s
          where d.id = candidate.id and s.enabled and s.rule = 'summary' and s.schedule_revision = d.schedule_revision
          returning d.*
        )
        select jsonb_build_object(
          'id', claimed.id,
          'attemptId', claimed.attempt_id,
          'kind', claimed.event,
          'eventAt', claimed.event_at,
          'startsToday', claimed.starts_today,
          'channelId', claimed.channel_id,
          'cohort', c.ordinal,
          'snapshotHour', claimed.snapshot_hour,
          'snapshot', to_jsonb(snapshot),
          'baseline', to_jsonb(baseline)
        ) as payload
        from claimed
        join public.cohorts c on c.id = claimed.cohort_id
        left join public.admission_application_count_snapshots snapshot
          on snapshot.cohort_id = c.id and snapshot.hour_at = claimed.snapshot_hour
        left join public.admission_application_count_snapshots baseline
          on baseline.cohort_id = c.id and baseline.hour_at = claimed.baseline_hour
      `)) as unknown as { payload: SlackAdmissionsDeliveryClaim }[];
      return rows.at(0)?.payload ?? null;
    }),
  );
}

export async function finishSlackAdmissionsAlert(input: {
  deliveryId: number;
  attemptId: string;
  outcome: 'sent' | 'failed' | 'unknown' | 'pending';
  messageTs: string | null;
  failureCode: string | null;
  retrySeconds?: number | null;
}) {
  if (input.outcome === 'pending' && input.failureCode !== 'rate_limited') throw new DatabaseError('22023');
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(20261203, 400)`);
      const rows = (await tx.execute(sql`
        update public.slack_admissions_deliveries d
        set state = case
            when ${input.outcome} = 'pending' and d.attempts >= 3 then 'failed'
            when ${input.outcome} = 'pending' and not exists (
              select 1 from public.slack_admissions_settings s
              where s.rule = 'summary' and s.enabled and s.schedule_revision = d.schedule_revision
            ) then 'cancelled'
            else ${input.outcome}
          end,
          slack_ts = ${input.messageTs},
          error_code = ${input.failureCode},
          available_at = statement_timestamp() + make_interval(secs => greatest(1, coalesce(${input.retrySeconds ?? null}::int, 60)))
        where id = ${input.deliveryId} and attempt_id = ${input.attemptId}::uuid and state = 'sending'
        returning
          id,
          state,
          date_trunc('minute', available_at + interval '59.999999 seconds', 'UTC') as retry_at,
          date_trunc('minute', available_at + interval '59.999999 seconds', 'UTC') >= statement_timestamp() + interval '1 year' as too_far
      `)) as unknown as { id: number; state: string; retry_at: string; too_far: boolean }[];
      const delivery = rows.at(0);
      if (!delivery || delivery.state !== 'pending') return;
      if (delivery.too_far) {
        await tx
          .update(slackAdmissionsDeliveries)
          .set({ state: 'failed' })
          .where(eq(slackAdmissionsDeliveries.id, delivery.id));
        return;
      }
      await tx.execute(sql`
        select cron.schedule(
          ${'dnd-slack-admissions-retry-' + delivery.id},
          to_char(${delivery.retry_at}::timestamptz at time zone 'UTC', 'MI HH24 DD MM') || ' *',
          format('select public.run_slack_admissions_retry(%s, %L::timestamptz)', ${delivery.id}::bigint, ${delivery.retry_at}::timestamptz)
        )
      `);
    }),
  );
}
