begin;

create table public.slack_admissions_settings (
  rule text primary key check (rule in ('summary', 'health')),
  channel_id text not null check (channel_id ~ '^[CG][A-Z0-9]{2,49}$'),
  enabled boolean not null,
  send_at time check (extract(second from send_at) = 0),
  check ((rule = 'summary') = (send_at is not null))
);

create table public.slack_admissions_incidents (
  cohort_id bigint primary key references public.cohorts,
  delayed_hour timestamptz not null
);

create table public.slack_admissions_deliveries (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts,
  event text not null check (event in ('summary', 'delayed', 'recovered')),
  event_at timestamptz not null,
  starts_today boolean not null default false,
  snapshot_hour timestamptz,
  baseline_hour timestamptz,
  state text not null default 'pending' check (state in ('pending', 'sending', 'sent', 'failed', 'unknown', 'cancelled')),
  available_at timestamptz not null default statement_timestamp(),
  attempts integer not null default 0,
  attempt_id uuid,
  channel_id text,
  slack_ts text,
  error_code text,
  unique (cohort_id, event, event_at)
);

create index slack_admissions_ready on public.slack_admissions_deliveries(available_at, id)
  where state in ('pending', 'sending');

create table public.slack_admissions_test_limits (
  actor uuid primary key references auth.users on delete cascade,
  next_at timestamptz not null
);

alter table public.slack_admissions_settings enable row level security;
alter table public.slack_admissions_incidents enable row level security;
alter table public.slack_admissions_deliveries enable row level security;
alter table public.slack_admissions_test_limits enable row level security;

revoke all on public.slack_admissions_settings, public.slack_admissions_incidents,
  public.slack_admissions_deliveries, public.slack_admissions_test_limits from public, anon, authenticated;

create function public.read_slack_admissions_settings(actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  return jsonb_build_object(
    'rules', coalesce((select jsonb_agg(jsonb_build_object(
      'rule', s.rule, 'channelId', s.channel_id, 'enabled', s.enabled, 'sendAt', to_char(s.send_at, 'HH24:MI')
    ) order by s.rule) from public.slack_admissions_settings s), '[]'::jsonb),
    'deliveries', coalesce((select jsonb_agg(to_jsonb(d) order by d.id desc) from (
      select id, event, event_at as "eventAt", channel_id as "channelId", state, error_code as "errorCode"
      from public.slack_admissions_deliveries order by id desc limit 10
    ) d), '[]'::jsonb)
  );
end $$;

create function public.save_slack_admissions_setting(actor uuid, target_rule text, target_channel text, active boolean, daily_at time)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  insert into public.slack_admissions_settings(rule, channel_id, enabled, send_at)
  values (target_rule, target_channel, active, daily_at)
  on conflict(rule) do update set channel_id = excluded.channel_id, enabled = excluded.enabled, send_at = excluded.send_at;
  insert into public.admin_audit(actor, operation, target) values (actor, 'slack-admissions.configure', target_rule);
end $$;

create function public.reserve_slack_admissions_test(actor uuid, target_channel text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  insert into public.slack_admissions_test_limits(actor, next_at)
  values (actor, statement_timestamp() + interval '30 seconds')
  on conflict on constraint slack_admissions_test_limits_pkey do update set next_at = excluded.next_at
  where slack_admissions_test_limits.next_at <= statement_timestamp();
  if not found then return false; end if;
  insert into public.admin_audit(actor, operation, target) values (actor, 'slack-admissions.test', target_channel);
  return true;
end $$;

create function public.plan_slack_admissions_alerts(at_time timestamptz default statement_timestamp())
returns void language plpgsql security definer set search_path = '' as $$
declare
  recruitment public.recruitment_controls%rowtype;
  local_day date := (at_time at time zone 'Asia/Seoul')::date;
  day_start timestamptz := local_day::timestamp at time zone 'Asia/Seoul';
  daily_time time;
  expected_hour timestamptz;
  complete_hour timestamptz;
  delayed_since timestamptz;
  latest_hour timestamptz;
  previous_hour timestamptz;
begin
  -- Serialize only the scheduler's brief planning transaction, never a Slack request.
  perform pg_advisory_xact_lock(20261203, 400);
  select * into recruitment from public.recruitment_controls where singleton for share;
  if not found or at_time < recruitment.starts_at
    or num_nonnulls(recruitment.designer_url, recruitment.developer_url) = 0 then return; end if;

  select send_at into daily_time from public.slack_admissions_settings where rule = 'summary' and enabled;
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

    insert into public.slack_admissions_deliveries(cohort_id, event, event_at, starts_today, snapshot_hour, baseline_hour)
    values (recruitment.cohort_id, 'summary', day_start,
      recruitment.starts_at >= day_start, latest_hour, previous_hour)
    on conflict (cohort_id, event, event_at) do nothing;
  end if;

  select delayed_hour into delayed_since from public.slack_admissions_incidents where cohort_id = recruitment.cohort_id;
  if not exists (select 1 from public.slack_admissions_settings where rule = 'health' and enabled) then
    if delayed_since is not null then
      delete from public.slack_admissions_incidents where cohort_id = recruitment.cohort_id;
    end if;
    return;
  end if;

  expected_hour := date_trunc('hour', least(at_time - interval '15 minutes', recruitment.ends_at), 'UTC');
  if expected_hour < recruitment.starts_at then return; end if;

  select hour_at into complete_hour
  from public.admission_application_count_snapshots s
  where s.cohort_id = recruitment.cohort_id and s.origin = 'scheduled'
    and s.hour_at between recruitment.starts_at and least(at_time, recruitment.ends_at)
    and (recruitment.designer_url is null or s.designer_read_at is not null)
    and (recruitment.developer_url is null or s.developer_read_at is not null)
  order by hour_at desc limit 1;

  if delayed_since is not null and complete_hour >= delayed_since then
    insert into public.slack_admissions_deliveries(cohort_id, event, event_at, snapshot_hour)
    values (recruitment.cohort_id, 'recovered', delayed_since, complete_hour)
    on conflict (cohort_id, event, event_at) do nothing;
    delete from public.slack_admissions_incidents where cohort_id = recruitment.cohort_id;
    delayed_since := null;
  end if;

  -- Check the last due hour after closing too. Do not start incidents for old recruitment periods.
  if delayed_since is null and at_time < recruitment.ends_at + interval '2 hours'
    and (complete_hour is null or complete_hour < expected_hour) then
    insert into public.slack_admissions_incidents(cohort_id, delayed_hour) values (recruitment.cohort_id, expected_hour);
    insert into public.slack_admissions_deliveries(cohort_id, event, event_at, snapshot_hour)
    values (recruitment.cohort_id, 'delayed', expected_hour, complete_hour)
    on conflict (cohort_id, event, event_at) do nothing;
  end if;
end $$;

create function public.claim_slack_admissions_alert()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  delivery public.slack_admissions_deliveries%rowtype;
  payload jsonb;
begin
  -- An interrupted sender may have already posted. Leave its outcome visible without resending.
  update public.slack_admissions_deliveries set state = 'unknown', error_code = 'send_interrupted'
  where state = 'sending' and available_at <= statement_timestamp();

  update public.slack_admissions_deliveries d set state = 'cancelled', error_code = 'disabled'
  where d.state = 'pending' and not exists (
    select 1 from public.slack_admissions_settings s where s.enabled
      and s.rule = case when d.event = 'summary' then 'summary' else 'health' end
  );

  select d.* into delivery from public.slack_admissions_deliveries d
  where d.state = 'pending' and d.available_at <= statement_timestamp()
  -- Preserve incident ordering while a delay notification is being sent or rate limited.
  and (d.event <> 'recovered' or not exists (
    select 1 from public.slack_admissions_deliveries prior
    where prior.cohort_id = d.cohort_id and prior.event_at = d.event_at
      and prior.event = 'delayed' and prior.state in ('pending', 'sending')
  ))
  order by d.id limit 1 for update skip locked;
  if not found then return null; end if;

  update public.slack_admissions_deliveries d set state = 'sending', attempts = d.attempts + 1,
    available_at = statement_timestamp() + interval '2 minutes', attempt_id = gen_random_uuid(),
    channel_id = s.channel_id
  from public.slack_admissions_settings s
  where d.id = delivery.id and s.enabled and s.rule = case when d.event = 'summary' then 'summary' else 'health' end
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

create function public.finish_slack_admissions_alert(delivery_id bigint, selected_attempt uuid,
  outcome text, message_ts text, failure_code text, retry_seconds integer default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if outcome not in ('sent', 'failed', 'unknown', 'pending') then raise invalid_parameter_value; end if;
  update public.slack_admissions_deliveries d
  set state = case when outcome = 'pending' and d.attempts >= 3 then 'failed' else outcome end,
    slack_ts = message_ts, error_code = failure_code,
    available_at = statement_timestamp() + make_interval(secs => greatest(15, least(coalesce(retry_seconds, 60), 900)))
  where id = delivery_id and attempt_id = selected_attempt and state = 'sending';
end $$;

revoke execute on function public.read_slack_admissions_settings(uuid),
  public.save_slack_admissions_setting(uuid,text,text,boolean,time), public.reserve_slack_admissions_test(uuid,text),
  public.plan_slack_admissions_alerts(timestamptz), public.claim_slack_admissions_alert(),
  public.finish_slack_admissions_alert(bigint,uuid,text,text,text,integer) from public, anon, authenticated;

grant execute on function public.read_slack_admissions_settings(uuid),
  public.save_slack_admissions_setting(uuid,text,text,boolean,time), public.reserve_slack_admissions_test(uuid,text),
  public.plan_slack_admissions_alerts(timestamptz), public.claim_slack_admissions_alert(),
  public.finish_slack_admissions_alert(bigint,uuid,text,text,text,integer) to service_role;

commit;
