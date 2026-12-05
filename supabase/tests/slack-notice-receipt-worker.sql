begin;
do $$
declare
  cohort bigint;
  tracked_weekly uuid := gen_random_uuid();
  tracked_standalone uuid := gen_random_uuid();
  standalone_id uuid := gen_random_uuid();
  sent_ts text := (extract(epoch from now() - interval '10 seconds'))::numeric(20,6)::text;
begin
  insert into public.cohorts (ordinal) values (98767) returning id into cohort;
  insert into public.weekly_slack_notices (cohort_id,week,channel_id,title,body,state,scheduled_at,slack_scheduled_id,delivery_ref,delivery_checked_at)
  values
    (cohort,1,'CTEST','당일 공지','본문','scheduled',now() - interval '5 minutes','due',tracked_weekly,null),
    (cohort,2,'CTEST','예정 공지','본문','scheduled',now() + interval '1 minute','future',gen_random_uuid(),null),
    (cohort,3,'CTEST','이전 공지','본문','scheduled',now() - interval '25 hours','expired',gen_random_uuid(),null),
    (cohort,4,'CTEST','이전 채널 공지','본문','scheduled',now() - interval '5 minutes','legacy',null,null),
    (cohort,5,'CTEST','확인 중인 공지','본문','scheduled',now() - interval '5 minutes','cooldown',gen_random_uuid(),now());
  insert into public.standalone_slack_notices
    (id,cohort_id,channel_id,title,body,state,scheduled_at,slack_scheduled_id,delivery_ref)
  values (standalone_id,cohort,'CTEST','별도 공지','본문','scheduled',now() - interval '3 minutes','separate',tracked_standalone);

  assert (select count(*) from public.due_slack_notice_receipt_targets(10)) = 2;
  assert (select week = 1 from public.due_slack_notice_receipt_targets(1));
  assert (select notice_id = standalone_id from public.due_slack_notice_receipt_targets(10) where week is null);
  perform public.claim_weekly_notice_receipt_check(cohort, 1::smallint);
  assert (select count(*) from public.due_slack_notice_receipt_targets(10)) = 1;
  perform public.record_weekly_notice_receipt(cohort, 1::smallint, 1, tracked_weekly, sent_ts);
  perform public.record_standalone_notice_receipt(cohort, standalone_id, 1, tracked_standalone, sent_ts);
  assert (select state = 'sent' and slack_ts = sent_ts from public.weekly_slack_notices where cohort_id = cohort and week = 1);
  assert (select state = 'sent' and slack_ts = sent_ts from public.standalone_slack_notices where id = standalone_id);
  assert not exists (select 1 from public.due_slack_notice_receipt_targets(10));
  assert not has_function_privilege('authenticated','public.due_slack_notice_receipt_targets(integer)','execute');
end
$$;
rollback;
