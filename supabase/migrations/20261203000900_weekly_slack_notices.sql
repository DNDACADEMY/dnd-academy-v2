create table public.weekly_slack_notices (
  cohort_id bigint not null references public.cohorts,
  week smallint not null check (week between 1 and 52),
  channel_id text not null check (channel_id ~ '^[CG][A-Z0-9]{2,49}$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 2800),
  revision integer not null default 1,
  state text not null default 'draft' check (state in ('draft', 'sending', 'sent', 'failed', 'unknown')),
  slack_ts text check (slack_ts ~ '^[0-9]+\.[0-9]+$'),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (cohort_id, week),
  check ((state = 'sent') = (slack_ts is not null and sent_at is not null))
);
alter table public.weekly_slack_notices enable row level security;
revoke all on public.weekly_slack_notices from anon, authenticated;
grant select on public.weekly_slack_notices to service_role;

create function public.save_weekly_slack_notice(
  actor uuid, target_cohort bigint, target_week smallint, expected_revision integer,
  target_channel text, next_title text, next_body text
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  perform public.require_admin(actor, 'content');
  if expected_revision = 0 then
    insert into public.weekly_slack_notices (cohort_id, week, channel_id, title, body)
    values (target_cohort, target_week, target_channel, next_title, next_body)
    on conflict (cohort_id, week) do nothing
    returning * into notice;
  else
    update public.weekly_slack_notices
    set channel_id = target_channel, title = next_title, body = next_body,
        revision = revision + 1, state = 'draft', updated_at = now()
    where cohort_id = target_cohort and week = target_week
      and revision = expected_revision and state in ('draft', 'failed')
    returning * into notice;
  end if;
  if notice.cohort_id is null then
    raise exception 'The notice has changed' using errcode = '40001';
  end if;
  return notice;
end;
$$;

create function public.claim_weekly_slack_notice(
  actor uuid, target_cohort bigint, target_week smallint, expected_revision integer, target_channel text
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  perform public.require_admin(actor, 'content');
  update public.weekly_slack_notices
  set state = 'sending', revision = revision + 1, updated_at = now()
  where cohort_id = target_cohort and week = target_week and channel_id = target_channel
    and revision = expected_revision and state in ('draft', 'failed')
  returning * into notice;
  if notice.cohort_id is null then
    raise exception 'The notice has changed' using errcode = '40001';
  end if;
  return notice;
end;
$$;

create function public.finish_weekly_slack_notice(
  target_cohort bigint, target_week smallint, expected_revision integer, outcome text, message_ts text
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  if outcome not in ('sent', 'failed', 'unknown') or ((outcome = 'sent') <> (message_ts is not null)) then
    raise exception 'Invalid delivery status' using errcode = '22023';
  end if;
  update public.weekly_slack_notices
  set state = outcome, slack_ts = message_ts, updated_at = now(),
      sent_at = case when outcome = 'sent' then now() end
  where cohort_id = target_cohort and week = target_week
    and revision = expected_revision and state = 'sending'
  returning * into notice;
  if notice.cohort_id is null then
    raise exception 'The notice has changed' using errcode = '40001';
  end if;
  return notice;
end;
$$;

revoke execute on function public.save_weekly_slack_notice(uuid,bigint,smallint,integer,text,text,text),
  public.claim_weekly_slack_notice(uuid,bigint,smallint,integer,text),
  public.finish_weekly_slack_notice(bigint,smallint,integer,text,text) from public, anon, authenticated;
grant execute on function public.save_weekly_slack_notice(uuid,bigint,smallint,integer,text,text,text),
  public.claim_weekly_slack_notice(uuid,bigint,smallint,integer,text),
  public.finish_weekly_slack_notice(bigint,smallint,integer,text,text) to service_role;
