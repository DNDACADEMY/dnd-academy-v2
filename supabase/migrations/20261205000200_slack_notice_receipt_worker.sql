begin;

create index weekly_slack_notices_pending_receipt
  on public.weekly_slack_notices (scheduled_at)
  where state = 'scheduled' and delivery_ref is not null;
create index standalone_slack_notices_pending_receipt
  on public.standalone_slack_notices (scheduled_at)
  where state = 'scheduled' and delivery_ref is not null;

create function public.due_slack_notice_receipt_targets(batch_size integer)
returns table (cohort_id bigint, week smallint, notice_id uuid)
language sql stable security definer set search_path = '' as $$
  select candidate.cohort_id, candidate.week, candidate.notice_id
  from (
    select n.cohort_id, n.week, null::uuid as notice_id, n.scheduled_at, n.delivery_checked_at
    from public.weekly_slack_notices n
    where n.state = 'scheduled' and n.delivery_ref is not null
      and n.scheduled_at between now() - interval '24 hours' and now()
    union all
    select n.cohort_id, null::smallint, n.id, n.scheduled_at, n.delivery_checked_at
    from public.standalone_slack_notices n
    where n.state = 'scheduled' and n.delivery_ref is not null
      and n.scheduled_at between now() - interval '24 hours' and now()
  ) candidate
  where candidate.delivery_checked_at is null
    or candidate.delivery_checked_at <= now() - interval '60 seconds'
  order by candidate.delivery_checked_at nulls first, candidate.scheduled_at,
           candidate.cohort_id, candidate.week, candidate.notice_id
  limit greatest(0, least(coalesce(batch_size, 0), 10));
$$;

revoke execute on function public.due_slack_notice_receipt_targets(integer) from public, anon, authenticated;
grant execute on function public.due_slack_notice_receipt_targets(integer) to service_role;

commit;
