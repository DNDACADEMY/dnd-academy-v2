create table public.cohort_week_periods (
  cohort_id bigint not null references public.cohorts,
  week smallint not null check (week between 1 and 52),
  starts_on date not null,
  ends_on date not null,
  primary key (cohort_id, week),
  check (starts_on <= ends_on)
);
alter table public.cohort_week_periods enable row level security;
revoke all on public.cohort_week_periods from anon, authenticated;
grant select on public.cohort_week_periods to service_role;

create function public.save_cohort_week_periods(
  actor uuid, target_cohort bigint, expected_periods jsonb, next_periods jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare current_periods jsonb;
begin
  perform public.require_admin(actor, 'content');
  perform 1 from public.cohorts where id = target_cohort for update;
  if not found then raise exception 'Unknown cohort' using errcode = '23503'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'week', week, 'starts_on', starts_on, 'ends_on', ends_on
  ) order by week), '[]')
  into current_periods from public.cohort_week_periods where cohort_id = target_cohort;
  if current_periods is distinct from expected_periods then
    raise exception 'Cohort periods have changed' using errcode = '40001';
  end if;
  if jsonb_array_length(next_periods) not between 1 and 52 or exists (
    select 1 from (
      select week, starts_on, ends_on, row_number() over (order by week) as position,
        lag(ends_on) over (order by week) as previous_end
      from jsonb_to_recordset(next_periods) as p(week smallint, starts_on date, ends_on date)
    ) periods
    where week is null or starts_on is null or ends_on is null or week <> position
      or starts_on > ends_on or starts_on <= previous_end
  ) then
    raise exception 'Invalid week periods' using errcode = '22023';
  end if;

  delete from public.cohort_week_periods where cohort_id = target_cohort;
  insert into public.cohort_week_periods (cohort_id, week, starts_on, ends_on)
  select target_cohort, p.week, p.starts_on, p.ends_on
  from jsonb_to_recordset(next_periods) as p(week smallint, starts_on date, ends_on date);
  return next_periods;
end;
$$;

alter table public.weekly_slack_notices
  drop constraint weekly_slack_notices_state_check,
  add constraint weekly_slack_notices_state_check check (
    state in ('draft', 'sending', 'sent', 'failed', 'unknown', 'scheduling', 'scheduled', 'cancelling')
  ),
  add column scheduled_at timestamptz,
  add column slack_scheduled_id text,
  add constraint weekly_slack_notices_reservation check (
    case
      when state = 'scheduling' then scheduled_at is not null and slack_scheduled_id is null
      when state in ('scheduled', 'cancelling') then scheduled_at is not null and slack_scheduled_id is not null
      when state = 'unknown' then slack_scheduled_id is null or scheduled_at is not null
      else scheduled_at is null and slack_scheduled_id is null
    end
  );

create function public.claim_weekly_notice_reservation(
  actor uuid, target_cohort bigint, target_week smallint, expected_revision integer,
  target_channel text, requested_at timestamptz
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  perform public.require_admin(actor, 'content');
  if requested_at is not null and (requested_at <= now() or requested_at > now() + interval '120 days') then
    raise exception 'Invalid reservation time' using errcode = '22023';
  end if;
  update public.weekly_slack_notices
  set state = case when requested_at is null then 'cancelling' else 'scheduling' end,
      scheduled_at = coalesce(requested_at, scheduled_at), revision = revision + 1, updated_at = now()
  where cohort_id = target_cohort and week = target_week and channel_id = target_channel
    and revision = expected_revision and (
      (requested_at is not null and state in ('draft', 'failed'))
      or (requested_at is null and state = 'scheduled' and scheduled_at > now() + interval '60 seconds')
    )
  returning * into notice;
  if notice.cohort_id is null then raise exception 'The reservation has changed' using errcode = '40001'; end if;
  return notice;
end;
$$;

create function public.finish_weekly_notice_reservation(
  target_cohort bigint, target_week smallint, expected_revision integer, outcome text, reservation_id text
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  update public.weekly_slack_notices
  set state = outcome,
      scheduled_at = case when outcome in ('scheduled', 'unknown') then scheduled_at end,
      slack_scheduled_id = case when outcome in ('scheduled', 'unknown') then coalesce(reservation_id, slack_scheduled_id) end,
      updated_at = now()
  where cohort_id = target_cohort and week = target_week and revision = expected_revision and (
    (state = 'scheduling' and ((outcome = 'scheduled' and reservation_id is not null)
      or (outcome in ('failed', 'unknown') and reservation_id is null)))
    or (state = 'cancelling' and outcome in ('draft', 'scheduled', 'unknown') and reservation_id is null)
  )
  returning * into notice;
  if notice.cohort_id is null then raise exception 'The reservation has changed' using errcode = '40001'; end if;
  return notice;
end;
$$;

revoke execute on function public.save_cohort_week_periods(uuid,bigint,jsonb,jsonb),
  public.claim_weekly_notice_reservation(uuid,bigint,smallint,integer,text,timestamptz),
  public.finish_weekly_notice_reservation(bigint,smallint,integer,text,text) from public, anon, authenticated;
grant execute on function public.save_cohort_week_periods(uuid,bigint,jsonb,jsonb),
  public.claim_weekly_notice_reservation(uuid,bigint,smallint,integer,text,timestamptz),
  public.finish_weekly_notice_reservation(bigint,smallint,integer,text,text) to service_role;
