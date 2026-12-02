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
  insert into public.cohorts(ordinal) values (9910) returning id into cohort;
  insert into public.cohorts(ordinal) values (9911) returning id into other_cohort;
  insert into public.admission_application_count_snapshots
    (cohort_id,hour_at,designer_count,designer_read_at,developer_read_at,backend_count,unclassified_count,origin)
  values
    (cohort,'2026-11-30 23:00:00+09',1,now(),now(),0,0,'backfill'),
    (cohort,'2026-12-01 00:00:00+09',2,now(),now(),1,0,'backfill'),
    (cohort,'2026-12-01 23:00:00+09',3,now(),null,null,null,'scheduled'),
    (cohort,'2026-12-02 00:00:00+09',4,now(),now(),0,0,'scheduled'),
    (other_cohort,'2026-12-01 00:00:00+09',9,now(),now(),9,0,'backfill');

  -- PostgREST must run each RPC in a transaction that permits the permission lock.
  assert (select provolatile = 'v' from pg_proc
          where oid = 'public.read_application_count_snapshot(uuid,integer)'::regprocedure);
  assert (select provolatile = 'v' from pg_proc
          where oid = 'public.read_application_count_history(uuid,integer,date)'::regprocedure);
  assert public.read_application_count_snapshot(actor,9910)->>'origin' = 'scheduled';

  result := public.read_application_count_history(actor,9910,'2026-12-01');
  assert jsonb_array_length(result) = 2;
  assert result#>>'{0,origin}' = 'scheduled';
  assert result#>>'{0,designer}' = '3';
  assert result#>'{0,unclassified}' = 'null'::jsonb;
  assert result#>>'{1,origin}' = 'backfill' and result#>>'{1,designer}' = '2';
  assert (result#>>'{1,hourAt}')::timestamptz = '2026-12-01 00:00:00+09'::timestamptz;
  assert result#>'{1,positions}' = '{"backend":1}'::jsonb;
  assert public.read_application_count_history(actor,9910,'2026-12-03') = '[]'::jsonb;
  begin
    perform public.read_application_count_history(content_actor,9910,'2026-12-01');
    raise exception 'content permission unexpectedly read admission counts';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('authenticated','public.read_application_count_history(uuid,integer,date)','execute');
end $test$;
rollback;
