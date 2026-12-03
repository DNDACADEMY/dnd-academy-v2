\set ON_ERROR_STOP on
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  content_actor uuid := gen_random_uuid();
  cohort bigint;
  previous_cohort bigint;
  slot timestamptz := date_trunc('hour', statement_timestamp(), 'UTC');
  data jsonb := '{"designer":{"count":0,"readAt":"2030-01-01T01:00:01Z"},"developer":{"readAt":"2030-01-01T01:00:01Z","positions":{"backend":2,"ios":1},"unclassified":0}}';
  result jsonb;
begin
  insert into auth.users(id) values (actor), (content_actor);
  insert into public.admin_accounts(user_id) values (actor), (content_actor);
  insert into public.admin_permissions(user_id,permission) values (actor,'admissions'), (content_actor,'content');
  insert into public.cohorts(ordinal) values (9910) returning id into cohort;
  insert into public.cohorts(ordinal) values (9911) returning id into previous_cohort;
  delete from public.recruitment_controls;
  insert into public.recruitment_controls(singleton,cohort_id,application_mode,starts_at,ends_at,designer_url,notification_url,passboard_mode)
    values (true,cohort,'auto',slot - interval '1 hour',slot,'https://example.com/designer','https://example.com/notify','auto');

  assert public.application_count_snapshot_target(slot) = jsonb_build_object('cohortId',cohort,'ordinal',9910,'version',1);
  assert public.application_count_snapshot_target(slot + interval '1 minute') is null;
  assert public.application_count_snapshot_target(slot - interval '1 hour') is null;
  assert public.application_count_snapshot_target(slot + interval '1 hour') is null;
  assert not public.save_application_count_snapshot(slot,cohort,2,data);
  assert public.save_application_count_snapshot(slot,cohort,1,data);
  assert not public.save_application_count_snapshot(slot,cohort,1,jsonb_set(data,'{designer,count}','99'));
  assert public.application_count_snapshot_target(slot) is null;
  assert (select count(*) from public.admission_application_count_snapshots where cohort_id=cohort) = 1;
  result := public.read_application_count_snapshot(actor,9910);
  assert result#>>'{designer,count}' = '0';
  assert result#>'{developer,positions}' = '{"backend":2,"ios":1}'::jsonb;
  assert public.read_application_count_snapshot(actor,9911) is null;
  begin
    perform public.read_application_count_snapshot(content_actor,9910);
    raise exception 'content permission unexpectedly read admissions counts';
  exception when insufficient_privilege then null;
  end;

  update public.recruitment_controls set cohort_id=previous_cohort, ends_at=slot - interval '1 minute', version=2;
  assert public.application_count_snapshot_target(slot) is null;
  assert not public.save_application_count_snapshot(slot,previous_cohort,2,data);
  assert public.read_application_count_snapshot(actor,9910) = result;
  assert not has_function_privilege('anon','public.read_application_count_snapshot(uuid,integer)','execute');
  assert not has_function_privilege('authenticated','public.save_application_count_snapshot(timestamptz,bigint,integer,jsonb)','execute');
end $test$;
rollback;
