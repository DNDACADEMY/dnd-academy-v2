begin;

alter table public.slack_admissions_settings
  add column schedule_revision bigint not null default 0 check (schedule_revision >= 0);
alter table public.slack_admissions_deliveries
  add column schedule_revision bigint not null default 0 check (schedule_revision >= 0),
  drop constraint slack_admissions_deliveries_cohort_id_event_event_at_key,
  add constraint slack_admissions_deliveries_schedule_key unique (cohort_id, event, event_at, schedule_revision);

create or replace function public.plan_slack_admissions_alerts(at_time timestamptz default statement_timestamp())
returns void language plpgsql security definer set search_path = '' as $$
declare
  recruitment public.recruitment_controls%rowtype;
  local_day date := (at_time at time zone 'Asia/Seoul')::date;
  day_start timestamptz := local_day::timestamp at time zone 'Asia/Seoul';
  daily_time time;
  revision bigint;
  latest_hour timestamptz;
  previous_hour timestamptz;
begin
  -- Serialize only the scheduler's brief planning transaction, never a Slack request.
  perform pg_advisory_xact_lock(20261203, 400);
  select * into recruitment from public.recruitment_controls where singleton for share;
  if not found or at_time < recruitment.starts_at
    or num_nonnulls(recruitment.designer_url, recruitment.developer_url) = 0 then return; end if;

  select send_at, schedule_revision into daily_time, revision from public.slack_admissions_settings where rule = 'summary' and enabled;
  if daily_time is not null and (at_time at time zone 'Asia/Seoul')::time >= daily_time
    and day_start <= recruitment.ends_at then
    select hour_at into latest_hour
    from public.admission_application_count_snapshots s
    where s.cohort_id = recruitment.cohort_id and s.hour_at between recruitment.starts_at and least(at_time, recruitment.ends_at)
      and (recruitment.designer_url is null or s.designer_read_at is not null)
      and (recruitment.developer_url is null or s.developer_read_at is not null)
    order by hour_at desc limit 1;

    select hour_at into previous_hour
    from public.admission_application_count_snapshots s
    where s.cohort_id = recruitment.cohort_id and s.hour_at >= greatest(day_start - interval '24 hours', recruitment.starts_at)
      and s.hour_at < day_start
      and (recruitment.designer_url is null or s.designer_read_at is not null)
      and (recruitment.developer_url is null or s.developer_read_at is not null)
    order by hour_at desc limit 1;

    insert into public.slack_admissions_deliveries(cohort_id, event, event_at, starts_today, snapshot_hour, baseline_hour, schedule_revision)
    values (recruitment.cohort_id, 'summary', day_start,
      recruitment.starts_at >= day_start, latest_hour, previous_hour, revision)
    on conflict (cohort_id, event, event_at, schedule_revision) do nothing;
  end if;

end $$;

create or replace function public.run_slack_admissions_daily(configured_time time)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target_delivery_id bigint;
  run_time timestamptz := statement_timestamp();
begin
  perform pg_advisory_xact_lock(20261203, 400);
  if not exists (
    select 1 from public.slack_admissions_settings
    where rule = 'summary' and enabled and send_at = configured_time
  ) then return; end if;

  perform public.plan_slack_admissions_alerts(run_time);
  select d.id into target_delivery_id
  from public.slack_admissions_deliveries d
  join public.recruitment_controls r on r.cohort_id = d.cohort_id and r.singleton
  join public.slack_admissions_settings s
    on s.rule = 'summary' and s.enabled and s.schedule_revision = d.schedule_revision
  where d.event = 'summary' and d.event_at = date_trunc('day', run_time, 'Asia/Seoul')
    and d.state = 'pending' and d.attempts = 0 and d.available_at <= run_time;

  if target_delivery_id is not null then
    perform public.dispatch_slack_admissions_delivery(target_delivery_id);
  end if;
end $$;

create or replace function public.save_slack_admissions_setting(actor uuid, target_rule text,
  target_channel text, active boolean, daily_at time)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved_revision bigint;
  retry_job_id bigint;
begin
  perform public.require_admin(actor, 'admissions');
  if target_rule is distinct from 'summary' then raise invalid_parameter_value; end if;

  -- The daily job and setting agree on the schedule before either change commits.
  perform pg_advisory_xact_lock(20261203, 400);
  insert into public.slack_admissions_settings as current_setting(rule, channel_id, enabled, send_at)
  values (target_rule, target_channel, active, daily_at)
  on conflict(rule) do update set
    channel_id = excluded.channel_id,
    enabled = excluded.enabled,
    send_at = excluded.send_at,
    schedule_revision = current_setting.schedule_revision
      + case when current_setting.send_at is distinct from excluded.send_at then 1 else 0 end
  returning schedule_revision into saved_revision;

  -- A superseded appointment cannot be claimed or retry after the new time is saved.
  for retry_job_id in
    with cancelled as (
      update public.slack_admissions_deliveries
      set state = 'cancelled', error_code = case when active then 'schedule_changed' else 'disabled' end
      where event = 'summary' and state = 'pending' and (not active or schedule_revision <> saved_revision)
      returning id
    )
    select j.jobid from cancelled d join cron.job j on j.jobname = 'dnd-slack-admissions-retry-' || d.id
  loop
    perform cron.unschedule(retry_job_id);
  end loop;

  perform public.sync_slack_admissions_schedule();
  insert into public.admin_audit(actor, operation, target) values (actor, 'slack-admissions.configure', target_rule);
end $$;

create or replace function public.claim_slack_admissions_delivery(target_delivery_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  delivery public.slack_admissions_deliveries%rowtype;
  payload jsonb;
begin
  update public.slack_admissions_deliveries set state = 'unknown', error_code = 'send_interrupted'
  where state = 'sending' and available_at <= statement_timestamp();

  with candidate as (
    select id from public.slack_admissions_deliveries
    where id = target_delivery_id and event = 'summary' and state = 'pending'
      and available_at <= statement_timestamp()
    for update skip locked
  )
  update public.slack_admissions_deliveries d set state = 'sending', attempts = d.attempts + 1,
    available_at = statement_timestamp() + interval '2 minutes', attempt_id = gen_random_uuid(),
    channel_id = s.channel_id
  from candidate, public.slack_admissions_settings s
  where d.id = candidate.id and s.enabled and s.rule = 'summary' and s.schedule_revision = d.schedule_revision
  returning d.* into delivery;
  if not found then return null; end if;

  select jsonb_build_object('id', delivery.id, 'attemptId', delivery.attempt_id,
    'kind', delivery.event, 'eventAt', delivery.event_at, 'startsToday', delivery.starts_today,
    'channelId', delivery.channel_id, 'cohort', c.ordinal, 'snapshotHour', delivery.snapshot_hour,
    'snapshot', to_jsonb(snapshot), 'baseline', to_jsonb(baseline))
  into payload
  from public.cohorts c
  left join public.admission_application_count_snapshots snapshot on snapshot.cohort_id = c.id and snapshot.hour_at = delivery.snapshot_hour
  left join public.admission_application_count_snapshots baseline on baseline.cohort_id = c.id and baseline.hour_at = delivery.baseline_hour
  where c.id = delivery.cohort_id;
  return payload;
end $$;

create or replace function public.finish_slack_admissions_alert(delivery_id bigint, selected_attempt uuid,
  outcome text, message_ts text, failure_code text, retry_seconds integer default null)
returns void language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  delivery public.slack_admissions_deliveries%rowtype;
  retry_at timestamptz;
begin
  if outcome is null or outcome not in ('sent', 'failed', 'unknown', 'pending')
    or (outcome = 'pending' and failure_code is distinct from 'rate_limited') then
    raise invalid_parameter_value;
  end if;
  -- Serialize retry registration with disabling the rule and removal of pending jobs.
  perform pg_advisory_xact_lock(20261203, 400);
  update public.slack_admissions_deliveries d
  set state = case
      when outcome = 'pending' and d.attempts >= 3 then 'failed'
      when outcome = 'pending' and not exists (
        select 1 from public.slack_admissions_settings s
        where s.rule = 'summary' and s.enabled and s.schedule_revision = d.schedule_revision
      ) then 'cancelled'
      else outcome
    end,
    slack_ts = message_ts, error_code = failure_code,
    available_at = statement_timestamp() + make_interval(secs => greatest(1, coalesce(retry_seconds, 60)))
  where id = delivery_id and attempt_id = selected_attempt and state = 'sending'
  returning d.* into delivery;

  if not found or delivery.state <> 'pending' then return; end if;
  retry_at := date_trunc('minute', delivery.available_at + interval '59.999999 seconds', 'UTC');
  -- The cron expression has no year field. Never schedule it for an earlier year.
  if retry_at >= statement_timestamp() + interval '1 year' then
    update public.slack_admissions_deliveries set state = 'failed' where id = delivery.id;
    return;
  end if;
  perform cron.schedule(
    'dnd-slack-admissions-retry-' || delivery.id,
    to_char(retry_at at time zone 'UTC', 'MI HH24 DD MM') || ' *',
    format('select public.run_slack_admissions_retry(%s, %L::timestamptz)', delivery.id, retry_at)
  );
end $$;

commit;
