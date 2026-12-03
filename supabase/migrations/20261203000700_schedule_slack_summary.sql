begin;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create function public.slack_admissions_worker_config()
returns table(url text, secret text, preview_bypass text)
language sql stable security definer set search_path = '' as $$
  select max(decrypted_secret) filter (where name = 'dnd_slack_admissions_url'),
    max(decrypted_secret) filter (where name = 'dnd_slack_admissions_worker_secret'),
    max(decrypted_secret) filter (where name = 'dnd_slack_admissions_preview_bypass')
  from vault.decrypted_secrets
  where name in ('dnd_slack_admissions_url', 'dnd_slack_admissions_worker_secret', 'dnd_slack_admissions_preview_bypass')
$$;

create function public.dispatch_slack_admissions_delivery(target_delivery_id bigint)
returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Authorization', 'Bearer ' || config.secret,
      'x-vercel-protection-bypass', config.preview_bypass
    )),
    body := jsonb_build_object('deliveryId', target_delivery_id),
    timeout_milliseconds := 60000
  )
  from public.slack_admissions_worker_config() config
  where config.url like 'https://%' and nullif(config.secret, '') is not null
$$;

create function public.run_slack_admissions_daily(configured_time time)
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
  where d.event = 'summary' and d.event_at = date_trunc('day', run_time, 'Asia/Seoul')
    and d.state = 'pending' and d.attempts = 0 and d.available_at <= run_time;

  if target_delivery_id is not null then
    perform public.dispatch_slack_admissions_delivery(target_delivery_id);
  end if;
end $$;

create function public.sync_slack_admissions_schedule()
returns void language plpgsql security definer set search_path = '' as $$
declare
  send_time time;
  utc_time time;
begin
  perform pg_advisory_xact_lock(20261203, 400);
  select send_at into send_time from public.slack_admissions_settings where rule = 'summary' and enabled;
  if send_time is null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'dnd-slack-admissions-alerts';
    return;
  end if;

  if not exists (select 1 from public.slack_admissions_worker_config()
    where url like 'https://%' and nullif(secret, '') is not null) then
    raise exception using errcode = '55000', message = 'Slack admissions worker is not configured';
  end if;
  if coalesce(current_setting('cron.timezone', true), 'GMT') not in ('UTC', 'Etc/UTC', 'GMT', 'Etc/GMT') then
    raise exception using errcode = '55000', message = 'Slack admissions requires UTC pg_cron';
  end if;

  utc_time := ((date '2000-01-01' + send_time) at time zone 'Asia/Seoul' at time zone 'UTC')::time;
  perform cron.schedule(
    'dnd-slack-admissions-alerts',
    format('%s %s * * *', extract(minute from utc_time)::int, extract(hour from utc_time)::int),
    format('select public.run_slack_admissions_daily(%L::time)', send_time)
  );
end $$;

create or replace function public.save_slack_admissions_setting(actor uuid, target_rule text,
  target_channel text, active boolean, daily_at time)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  if target_rule is distinct from 'summary' then raise invalid_parameter_value; end if;

  -- The daily job and setting agree on the schedule before either change commits.
  perform pg_advisory_xact_lock(20261203, 400);
  insert into public.slack_admissions_settings(rule, channel_id, enabled, send_at)
  values (target_rule, target_channel, active, daily_at)
  on conflict(rule) do update set channel_id = excluded.channel_id, enabled = excluded.enabled, send_at = excluded.send_at;

  if not active then
    update public.slack_admissions_deliveries set state = 'cancelled', error_code = 'disabled'
    where event = 'summary' and state = 'pending';
    perform cron.unschedule(jobid) from cron.job where jobname ~ '^dnd-slack-admissions-retry-[0-9]+$';
  end if;

  perform public.sync_slack_admissions_schedule();
  insert into public.admin_audit(actor, operation, target) values (actor, 'slack-admissions.configure', target_rule);
end $$;

create function public.run_slack_admissions_retry(target_delivery_id bigint, due_at timestamptz)
returns void language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  run_time timestamptz := statement_timestamp();
  removed boolean;
begin
  if run_time < due_at then return; end if;
  perform pg_advisory_xact_lock(20261203, 400);
  select cron.unschedule(jobid) into removed from cron.job
  where jobname = 'dnd-slack-admissions-retry-' || target_delivery_id
    and command = format('select public.run_slack_admissions_retry(%s, %L::timestamptz)', target_delivery_id, due_at);
  if removed is distinct from true then return; end if;

  if run_time < due_at + interval '1 hour' and exists (
    select 1 from public.slack_admissions_deliveries d
    join public.slack_admissions_settings s on s.rule = 'summary' and s.enabled
    where d.id = target_delivery_id and d.event = 'summary' and d.state = 'pending'
      and d.error_code = 'rate_limited' and d.available_at <= run_time
  ) then
    perform public.dispatch_slack_admissions_delivery(target_delivery_id);
  end if;
end $$;

create function public.claim_slack_admissions_delivery(target_delivery_id bigint)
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
  where d.id = candidate.id and s.enabled and s.rule = 'summary'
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
        select 1 from public.slack_admissions_settings where rule = 'summary' and enabled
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

revoke execute on function public.slack_admissions_worker_config(),
  public.dispatch_slack_admissions_delivery(bigint), public.run_slack_admissions_daily(time),
  public.sync_slack_admissions_schedule(), public.run_slack_admissions_retry(bigint,timestamptz),
  public.claim_slack_admissions_delivery(bigint) from public, anon, authenticated, service_role;
grant execute on function public.claim_slack_admissions_delivery(bigint) to service_role;

-- Replace the legacy polling job. Databases without an enabled rule or worker
-- credentials remain inactive until the alert is configured.
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'dnd-slack-admissions-alerts';
  if exists (select 1 from public.slack_admissions_worker_config()
    where url like 'https://%' and nullif(secret, '') is not null) then
    perform public.sync_slack_admissions_schedule();
  end if;
end $$;

commit;
