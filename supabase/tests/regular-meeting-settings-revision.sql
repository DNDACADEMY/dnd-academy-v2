begin;
do $$
declare
  actor uuid := gen_random_uuid();
  first jsonb;
  next jsonb;
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  tuesday date := today + ((9 - extract(isodow from today)::int) % 7) + 7;
  chosen_date date := tuesday + 3;
  job jsonb;
begin
  insert into auth.users (id) values (actor);
  insert into public.admin_accounts (user_id) values (actor);
  insert into public.admin_permissions (user_id, permission) values (actor, 'content');
  first := public.save_regular_meeting_settings_if_current(actor, 0, true, 'UFIRST', 'CORIGINAL', null, null);
  assert first->>'revision' = '1', 'the first writer creates a revision';
  assert public.save_regular_meeting_settings_if_current(actor, 0, true, 'USECOND', 'CORIGINAL', null, null) is null,
    'a second first-time writer cannot replace the new settings';
  next := public.save_regular_meeting_settings_if_current(
    actor, (first->>'revision')::integer, true, 'UFIRST', 'CNEWCHANNEL', chosen_date, 'CREMINDER'
  );
  assert (next->>'revision')::integer > (first->>'revision')::integer;
  assert public.save_regular_meeting_settings_if_current(
    actor, (first->>'revision')::integer, true, 'USECOND', 'CORIGINAL', null, null
  ) is null, 'an older writer cannot restore the previous channel';
  assert (select channel_id from public.regular_meeting_settings where singleton) = 'CNEWCHANNEL';

  job := public.claim_regular_meeting((tuesday + time '09:05') at time zone 'Asia/Seoul');
  assert job->>'meeting_date' = chosen_date::text;
  assert (select next_meeting_date is null and revision > (next->>'revision')::integer
          from public.regular_meeting_settings where singleton), 'consuming a one-off date changes the revision';
  assert public.save_regular_meeting_settings_if_current(
    actor, (next->>'revision')::integer, false, 'UFIRST', 'CNEWCHANNEL', chosen_date, 'CREMINDER'
  ) is null;
  assert not has_function_privilege('authenticated',
    'public.save_regular_meeting_settings_if_current(uuid,integer,boolean,text,text,date,text)', 'execute');
end
$$;
rollback;
