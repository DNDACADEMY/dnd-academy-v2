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

do $$
declare
  actor uuid := 'c07578d9-23cc-491a-b954-3977202d0900';
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  tuesday date := today + ((9 - extract(isodow from today)::int) % 7) + 35;
  friday date := tuesday + 3;
  approval_at timestamptz := (tuesday + time '09:00') at time zone 'Asia/Seoul';
  reminder_at timestamptz := (friday + time '09:00') at time zone 'Asia/Seoul';
  job jsonb;
begin
  perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST', friday);
  assert public.claim_regular_meeting(approval_at - interval '1 second') is null;
  job := public.claim_regular_meeting(approval_at);
  assert job->>'meeting_date' = friday::text and job->>'confirmation_date' = tuesday::text;
  assert public.claim_regular_meeting(approval_at + interval '10 seconds') is null;
  assert (select next_meeting_date from public.regular_meeting_settings where singleton) is null;
  begin
    perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST', friday + 1);
    raise exception 'changed a meeting date after the confirmation request';
  exception when invalid_parameter_value then null;
  end;

  perform public.finish_regular_meeting(friday, 'requesting', 'awaiting');
  assert public.decide_regular_meeting(friday, 'UAPPROVER', true, approval_at + interval '14 hours') = 'approved';
  job := public.claim_regular_meeting(approval_at + interval '14 hours', friday);
  assert job->>'state' = 'publishing';
  assert public.claim_regular_meeting_reminder(reminder_at) is null;
  perform public.finish_regular_meeting(friday, 'publishing', 'sent', 'https://www.notion.so/meeting', '1796774400.12345');
  assert public.claim_regular_meeting_reminder(reminder_at - interval '1 second') is null;
  job := public.claim_regular_meeting_reminder(reminder_at);
  assert job->>'meeting_date' = friday::text and job->>'notion_url' = 'https://www.notion.so/meeting';
  assert public.claim_regular_meeting_reminder(reminder_at + interval '30 seconds') is null;
  perform public.finish_regular_meeting_reminder(friday, '1796774401.12345');
  assert public.claim_regular_meeting_reminder(reminder_at + interval '5 minutes') is null;
  assert (select reminder_state from public.regular_meetings where meeting_date = friday) = 'sent';

  perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST', friday + 7);
  job := public.claim_regular_meeting(approval_at + interval '7 days');
  assert job->>'meeting_date' = (friday + 7)::text;
  perform public.finish_regular_meeting(friday + 7, 'requesting', 'awaiting');
  assert public.decide_regular_meeting(friday + 7, 'UAPPROVER', true,
    approval_at + interval '7 days 15 hours') = 'expired';
  assert public.claim_regular_meeting_reminder(reminder_at + interval '7 days') is null;
  assert not has_function_privilege('anon', 'public.claim_regular_meeting_reminder(timestamptz)', 'execute');

  perform public.save_regular_meeting_settings(actor, true, 'UAPPROVER', 'CTEST', null, 'CREMINDERS');
  job := public.claim_regular_meeting(approval_at + interval '14 days');
  assert job->>'meeting_date' = (tuesday + 15)::text;
  perform public.finish_regular_meeting(tuesday + 15, 'requesting', 'awaiting');
  assert public.reschedule_regular_meeting(tuesday + 15, 'UOTHER', tuesday + 18, time '20:30',
    approval_at + interval '14 days 1 hour') = 'unavailable';
  assert public.reschedule_regular_meeting(tuesday + 15, 'UAPPROVER', tuesday + 22, time '20:30',
    approval_at + interval '14 days 1 hour') = 'invalid_date';
  assert public.reschedule_regular_meeting(tuesday + 15, 'UAPPROVER', tuesday + 18, time '08:00',
    approval_at + interval '14 days 1 hour') = 'invalid_time';
  assert public.reschedule_regular_meeting(tuesday + 15, 'UAPPROVER', tuesday + 18, time '20:30',
    approval_at + interval '14 days 1 hour') = 'approved';
  assert public.reschedule_regular_meeting(tuesday + 15, 'UAPPROVER', tuesday + 18, time '20:30',
    approval_at + interval '14 days 1 hour') = 'unavailable';
  job := public.claim_regular_meeting(approval_at + interval '14 days 1 hour', tuesday + 18);
  assert job->>'state' = 'publishing' and job->>'meeting_time' = '20:30:00';
  perform public.finish_regular_meeting(tuesday + 18, 'publishing', 'sent', 'https://www.notion.so/meeting', '1796774402.12345');
  reminder_at := ((tuesday + 18) + time '09:00') at time zone 'Asia/Seoul';
  assert public.claim_regular_meeting_reminder(reminder_at - interval '1 second') is null;
  job := public.claim_regular_meeting_reminder(reminder_at);
  assert job->>'channel_id' = 'CREMINDERS' and job->>'meeting_time' = '20:30:00';
  assert not has_function_privilege('anon', 'public.reschedule_regular_meeting(date,text,date,time,timestamptz)', 'execute');
end
$$;
rollback;
