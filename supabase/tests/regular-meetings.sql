begin;
do $$
declare
  actor uuid := 'c07578d9-23cc-491a-b954-3977202d0900';
  first_day date := '2026-12-09';
  second_day date := '2026-12-16';
  third_day date := '2026-12-23';
  job jsonb;
begin
  insert into auth.users (id) values (actor);
  insert into public.admin_accounts (user_id) values (actor);
  begin
    perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST');
    raise exception 'unauthorized admin saved a meeting';
  exception when insufficient_privilege then null;
  end;
  insert into public.admin_permissions (user_id, permission) values (actor, 'content');

  perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST');
  assert public.claim_regular_meeting('2026-12-08 08:59:59+09') is null;
  assert public.claim_regular_meeting('2026-12-08 09:00:00+09', first_day) is null;
  job := public.claim_regular_meeting('2026-12-08 09:00:00+09');
  assert job->>'state' = 'requesting' and job->>'meeting_date' = first_day::text;
  assert public.claim_regular_meeting('2026-12-08 09:00:00+09') is null;
  perform public.finish_regular_meeting(first_day, 'requesting', 'awaiting');
  perform public.save_regular_meeting_settings(actor, true, 'UNEXTUSER', 'CNEXT');
  assert public.decide_regular_meeting(first_day, 'UNEXTUSER', true, '2026-12-08 12:00:00+09') = 'unchanged';
  assert public.decide_regular_meeting(first_day, 'UAPPROVER', true, '2026-12-08 23:59:59.999999+09') = 'approved';
  assert public.decide_regular_meeting(first_day, 'UAPPROVER', false, '2026-12-08 23:59:59.999999+09') = 'unchanged';
  assert public.claim_regular_meeting('2026-12-09 00:00:00+09', second_day) is null;
  job := public.claim_regular_meeting('2026-12-09 00:00:00+09', first_day);
  assert job->>'state' = 'publishing' and job->>'channel_id' = 'CTEST';
  assert public.claim_regular_meeting('2026-12-09 00:00:00+09') is null;
  perform public.finish_regular_meeting(first_day, 'publishing', 'publishing', 'https://www.notion.so/page');
  perform public.finish_regular_meeting(first_day, 'publishing', 'sent', 'https://www.notion.so/page', '1796774400.12345');
  assert (select state from public.regular_meetings where meeting_date = first_day) = 'sent';

  job := public.claim_regular_meeting('2026-12-15 09:00:00+09');
  assert job->>'channel_id' = 'CNEXT' and job->>'approver_id' = 'UNEXTUSER';
  perform public.finish_regular_meeting(second_day, 'requesting', 'awaiting');
  assert public.decide_regular_meeting(second_day, 'UNEXTUSER', false, '2026-12-15 12:00:00+09') = 'skipped';
  assert public.claim_regular_meeting('2026-12-15 12:00:00+09') is null;

  job := public.claim_regular_meeting('2026-12-22 09:00:00+09');
  assert job->>'meeting_date' = third_day::text;
  perform public.finish_regular_meeting(third_day, 'requesting', 'awaiting');
  assert public.claim_regular_meeting('2026-12-23 00:00:00+09') is null;
  assert public.decide_regular_meeting(third_day, 'UNEXTUSER', true, '2026-12-23 00:00:00+09') = 'expired';
  assert (select state from public.regular_meetings where meeting_date = third_day) = 'expired';
  assert not exists (select 1 from public.regular_meetings where meeting_date in (second_day, third_day)
    and (notion_url is not null or slack_ts is not null));

  assert not has_function_privilege('anon', 'public.decide_regular_meeting(date,text,boolean,timestamptz)', 'execute');
  assert not has_table_privilege('authenticated', 'public.regular_meetings', 'select');
end
$$;
rollback;
