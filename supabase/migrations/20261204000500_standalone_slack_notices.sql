create table public.standalone_slack_notices (
  id uuid primary key,
  cohort_id bigint not null references public.cohorts,
  channel_id text not null check (channel_id ~ '^[CG][A-Z0-9]{2,49}$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 2800),
  revision integer not null default 1,
  state text not null default 'draft' check (
    state in ('draft', 'sending', 'sent', 'failed', 'unknown', 'scheduling', 'scheduled', 'cancelling')
  ),
  slack_ts text check (slack_ts ~ '^[0-9]{9,12}[.][0-9]{1,6}$'),
  sent_at timestamptz,
  scheduled_at timestamptz,
  slack_scheduled_id text,
  delivery_ref uuid,
  delivery_checked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((state = 'sent') = (slack_ts is not null and sent_at is not null)),
  check (
    case
      when state = 'scheduling' then scheduled_at is not null and slack_scheduled_id is null
      when state in ('scheduled', 'cancelling') then scheduled_at is not null and slack_scheduled_id is not null
      when state = 'unknown' then slack_scheduled_id is null or scheduled_at is not null
      else scheduled_at is null and slack_scheduled_id is null
    end
  )
);

create index standalone_slack_notices_cohort_history on public.standalone_slack_notices (cohort_id, created_at desc, id desc);
alter table public.standalone_slack_notices enable row level security;
revoke all on public.standalone_slack_notices from public, anon, authenticated, service_role;
grant select on public.standalone_slack_notices to service_role;

create function public.save_standalone_slack_notice(
  actor uuid, target_cohort bigint, target_id uuid, expected_revision integer,
  target_channel text, next_title text, next_body text
) returns public.standalone_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.standalone_slack_notices;
begin
  perform public.require_admin(actor, 'content');
  if expected_revision = 0 then
    insert into public.standalone_slack_notices (id, cohort_id, channel_id, title, body)
    values (target_id, target_cohort, target_channel, next_title, next_body)
    on conflict (id) do nothing
    returning * into notice;
  else
    update public.standalone_slack_notices
    set channel_id = target_channel, title = next_title, body = next_body,
        revision = revision + 1, state = 'draft'
    where id = target_id and cohort_id = target_cohort and revision = expected_revision
      and state in ('draft', 'failed')
    returning * into notice;
  end if;
  if notice.id is null then raise serialization_failure; end if;
  return notice;
end
$$;

create function public.claim_standalone_slack_notice(
  actor uuid, target_cohort bigint, target_id uuid, expected_revision integer,
  target_channel text, delivery_action text, requested_at timestamptz
) returns public.standalone_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.standalone_slack_notices;
begin
  perform public.require_admin(actor, 'content');
  if delivery_action = 'schedule' and
    (requested_at is null or requested_at <= now() or requested_at > now() + interval '120 days')
  then raise invalid_parameter_value; end if;

  update public.standalone_slack_notices
  set state = case delivery_action when 'send' then 'sending' when 'schedule' then 'scheduling' else 'cancelling' end,
      scheduled_at = case when delivery_action = 'schedule' then requested_at else scheduled_at end,
      delivery_ref = case when delivery_action = 'schedule' then gen_random_uuid() else delivery_ref end,
      delivery_checked_at = null, revision = revision + 1
  where id = target_id and cohort_id = target_cohort and channel_id = target_channel and revision = expected_revision
    and (
      (delivery_action in ('send', 'schedule') and state in ('draft', 'failed'))
      or (delivery_action = 'cancel' and state = 'scheduled' and scheduled_at > now() + interval '5 minutes')
    )
  returning * into notice;
  if notice.id is null then raise serialization_failure; end if;
  return notice;
end
$$;

create function public.finish_standalone_slack_notice(
  target_cohort bigint, target_id uuid, expected_revision integer, outcome text, slack_result text
) returns public.standalone_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.standalone_slack_notices;
begin
  update public.standalone_slack_notices
  set state = outcome, slack_ts = case when outcome = 'sent' then slack_result end,
      sent_at = case when outcome = 'sent' then to_timestamp(slack_result::double precision) end,
      scheduled_at = case when outcome in ('scheduled', 'unknown') then scheduled_at end,
      slack_scheduled_id = case when state = 'scheduling' and outcome = 'scheduled' then slack_result
                               when outcome in ('scheduled', 'unknown') then slack_scheduled_id end,
      delivery_ref = case when outcome in ('scheduled', 'unknown') then delivery_ref end,
      revision = revision + 1
  where id = target_id and cohort_id = target_cohort and revision = expected_revision and (
    (state = 'sending' and ((outcome = 'sent' and slack_result ~ '^[0-9]{9,12}[.][0-9]{1,6}$')
      or (outcome in ('failed', 'unknown') and slack_result is null)))
    or (state = 'scheduling' and ((outcome = 'scheduled' and slack_result is not null)
      or (outcome in ('failed', 'unknown') and slack_result is null)))
    or (state = 'cancelling' and outcome in ('draft', 'scheduled', 'unknown') and slack_result is null)
  )
  returning * into notice;
  if notice.id is null then raise serialization_failure; end if;
  return notice;
end
$$;

create function public.claim_standalone_notice_receipt_check(target_cohort bigint, target_id uuid)
returns public.standalone_slack_notices
language sql security definer set search_path = '' as $$
  update public.standalone_slack_notices
  set delivery_checked_at = now()
  where id = target_id and cohort_id = target_cohort and state = 'scheduled'
    and delivery_ref is not null and scheduled_at <= now()
    and (delivery_checked_at is null or delivery_checked_at <= now() - interval '30 seconds')
  returning *
$$;

create function public.record_standalone_notice_receipt(
  target_cohort bigint, target_id uuid, expected_revision integer, expected_ref uuid, message_ts text
) returns public.standalone_slack_notices
language plpgsql security definer set search_path = '' as $$
declare
  delivered_at timestamptz;
  notice public.standalone_slack_notices;
begin
  if message_ts is null or message_ts !~ '^[0-9]{9,12}[.][0-9]{1,6}$' then raise invalid_parameter_value; end if;
  delivered_at := to_timestamp(message_ts::double precision);
  update public.standalone_slack_notices
  set state = 'sent', slack_ts = message_ts, sent_at = delivered_at, scheduled_at = null,
      slack_scheduled_id = null, revision = revision + 1
  where id = target_id and cohort_id = target_cohort and state = 'scheduled'
    and revision = expected_revision and delivery_ref = expected_ref
    and delivered_at between scheduled_at and least(scheduled_at + interval '30 minutes', now())
  returning * into notice;
  return notice;
end
$$;

revoke execute on function public.save_standalone_slack_notice(uuid,bigint,uuid,integer,text,text,text),
  public.claim_standalone_slack_notice(uuid,bigint,uuid,integer,text,text,timestamptz),
  public.finish_standalone_slack_notice(bigint,uuid,integer,text,text),
  public.claim_standalone_notice_receipt_check(bigint,uuid),
  public.record_standalone_notice_receipt(bigint,uuid,integer,uuid,text) from public, anon, authenticated;
grant execute on function public.save_standalone_slack_notice(uuid,bigint,uuid,integer,text,text,text),
  public.claim_standalone_slack_notice(uuid,bigint,uuid,integer,text,text,timestamptz),
  public.finish_standalone_slack_notice(bigint,uuid,integer,text,text),
  public.claim_standalone_notice_receipt_check(bigint,uuid),
  public.record_standalone_notice_receipt(bigint,uuid,integer,uuid,text) to service_role;
