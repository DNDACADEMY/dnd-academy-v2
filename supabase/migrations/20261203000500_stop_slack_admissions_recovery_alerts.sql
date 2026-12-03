begin;

-- Preserve delivery history and retire unsent recovery notifications.
update public.slack_admissions_deliveries
set state = 'cancelled', error_code = 'notification_retired'
where event = 'recovered' and state = 'pending';

create or replace function public.plan_slack_admissions_alerts(at_time timestamptz default statement_timestamp())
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

create or replace function public.claim_slack_admissions_alert()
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
    and d.event in ('summary', 'delayed')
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

commit;
