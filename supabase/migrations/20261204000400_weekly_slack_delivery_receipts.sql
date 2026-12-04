alter table public.weekly_slack_notices
  add column delivery_ref uuid,
  add column delivery_checked_at timestamptz;

-- Keep the original reservation RPC for older app builds during a rollout.
create function public.claim_tracked_weekly_notice_reservation(
  actor uuid, target_cohort bigint, target_week smallint, expected_revision integer,
  target_channel text, requested_at timestamptz
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare notice public.weekly_slack_notices;
begin
  if requested_at is null then raise invalid_parameter_value; end if;
  notice := public.claim_weekly_notice_reservation(
    actor, target_cohort, target_week, expected_revision, target_channel, requested_at
  );
  update public.weekly_slack_notices
  set delivery_ref = gen_random_uuid(), delivery_checked_at = null
  where cohort_id = notice.cohort_id and week = notice.week
  returning * into notice;
  return notice;
end
$$;

-- Claims prevent multiple open admin screens from polling Slack for the same reservation at once.
create function public.claim_weekly_notice_receipt_check(target_cohort bigint, target_week smallint)
returns public.weekly_slack_notices
language sql security definer set search_path = '' as $$
  update public.weekly_slack_notices
  set delivery_checked_at = now()
  where cohort_id = target_cohort and week = target_week and state = 'scheduled'
    and delivery_ref is not null and scheduled_at <= now()
    and (delivery_checked_at is null or delivery_checked_at <= now() - interval '30 seconds')
  returning *
$$;

create function public.record_weekly_notice_receipt(
  target_cohort bigint, target_week smallint, expected_revision integer, expected_ref uuid, message_ts text
) returns public.weekly_slack_notices
language plpgsql security definer set search_path = '' as $$
declare
  delivered_at timestamptz;
  notice public.weekly_slack_notices;
begin
  if message_ts is null or message_ts !~ '^[0-9]{9,12}[.][0-9]{1,6}$' then
    raise invalid_parameter_value;
  end if;
  delivered_at := to_timestamp(message_ts::double precision);
  update public.weekly_slack_notices
  set state = 'sent', slack_ts = message_ts, sent_at = delivered_at, scheduled_at = null,
      slack_scheduled_id = null, revision = revision + 1, updated_at = now()
  where cohort_id = target_cohort and week = target_week and state = 'scheduled'
    and revision = expected_revision and delivery_ref = expected_ref
    and delivered_at between scheduled_at and least(scheduled_at + interval '30 minutes', now())
  returning * into notice;
  return notice;
end
$$;

revoke execute on function public.claim_tracked_weekly_notice_reservation(uuid,bigint,smallint,integer,text,timestamptz),
  public.claim_weekly_notice_receipt_check(bigint,smallint),
  public.record_weekly_notice_receipt(bigint,smallint,integer,uuid,text) from public, anon, authenticated;
grant execute on function public.claim_tracked_weekly_notice_reservation(uuid,bigint,smallint,integer,text,timestamptz),
  public.claim_weekly_notice_receipt_check(bigint,smallint),
  public.record_weekly_notice_receipt(bigint,smallint,integer,uuid,text) to service_role;
