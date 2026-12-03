begin;

update public.slack_admissions_settings set enabled = false where rule = 'health' and enabled;

update public.slack_admissions_deliveries
set state = 'cancelled', error_code = 'notification_retired'
where event in ('delayed', 'recovered') and state = 'pending';

create or replace function public.plan_slack_admissions_alerts(at_time timestamptz default statement_timestamp())
returns void language plpgsql security definer set search_path = '' as $$
declare
  recruitment public.recruitment_controls%rowtype;
  local_day date := (at_time at time zone 'Asia/Seoul')::date;
  day_start timestamptz := local_day::timestamp at time zone 'Asia/Seoul';
  daily_time time;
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
  where d.state = 'pending' and d.event = 'summary' and not exists (
    select 1 from public.slack_admissions_settings s where s.enabled
      and s.rule = 'summary'
  );

  select d.* into delivery from public.slack_admissions_deliveries d
  where d.state = 'pending' and d.available_at <= statement_timestamp()
    and d.event = 'summary'
  order by d.id limit 1 for update skip locked;
  if not found then return null; end if;

  update public.slack_admissions_deliveries d set state = 'sending', attempts = d.attempts + 1,
    available_at = statement_timestamp() + interval '2 minutes', attempt_id = gen_random_uuid(),
    channel_id = s.channel_id
  from public.slack_admissions_settings s
  where d.id = delivery.id and s.enabled and s.rule = 'summary'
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
