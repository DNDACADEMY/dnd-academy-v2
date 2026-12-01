\set ON_ERROR_STOP on
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  content_actor uuid := gen_random_uuid();
  cohort bigint;
  other_cohort bigint;
  result jsonb;
begin
  insert into auth.users(id) values (actor), (content_actor);
  insert into public.admin_accounts(user_id) values (actor), (content_actor);
  insert into public.admin_permissions(user_id,permission) values (actor,'admissions'), (content_actor,'content');
  insert into public.cohorts(ordinal) values (9920) returning id into cohort;
  insert into public.cohorts(ordinal) values (9921) returning id into other_cohort;
  insert into public.admission_application_count_snapshots
    (cohort_id,hour_at,designer_count,designer_read_at,developer_read_at,backend_count,unclassified_count,origin)
  values
    (cohort,'2026-10-31 23:00:00+09',1,now(),now(),0,0,'backfill'),
    (cohort,'2026-11-01 00:00:00+09',2,now(),now(),1,0,'backfill'),
    (cohort,'2026-11-01 23:00:00+09',3,now(),now(),2,0,'backfill'),
    (cohort,'2026-12-01 00:00:00+09',4,now(),now(),3,0,'scheduled'),
    (cohort,'2026-12-01 15:00:00+09',null,null,now(),4,0,'scheduled'),
    (cohort,'2026-12-02 00:00:00+09',5,now(),now(),5,0,'scheduled'),
    (other_cohort,'2026-12-01 23:00:00+09',9,now(),now(),9,0,'backfill');

  result := public.read_application_count_daily_history(actor,9920,'2026-12-01');
  assert jsonb_array_length(result) = 2;
  assert (result#>>'{0,hourAt}')::timestamptz = '2026-12-01 15:00:00+09'::timestamptz;
  assert result#>'{0,designer}' = 'null'::jsonb and result#>'{0,positions}' = '{"backend":4}'::jsonb;
  assert result#>>'{0,origin}' = 'scheduled';
  assert (result#>>'{1,hourAt}')::timestamptz = '2026-11-01 23:00:00+09'::timestamptz;
  assert result#>>'{1,designer}' = '3';
  assert public.read_application_count_daily_history(actor,9920,'2027-02-01') = '[]'::jsonb;
  begin
    perform public.read_application_count_daily_history(content_actor,9920,'2026-12-01');
    raise exception 'content permission unexpectedly read daily admission counts';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('authenticated','public.read_application_count_daily_history(uuid,integer,date)','execute');
  assert (select provolatile = 'v' from pg_proc
          where oid = 'public.read_application_count_daily_history(uuid,integer,date)'::regprocedure);
end $test$;
rollback;
