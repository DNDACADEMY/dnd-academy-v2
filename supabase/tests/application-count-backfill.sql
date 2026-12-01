\set ON_ERROR_STOP on
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  content_actor uuid := gen_random_uuid();
  cohort bigint;
  slot timestamptz := date_trunc('hour', statement_timestamp(), 'UTC');
  earlier timestamptz := slot - interval '1 hour';
  snapshots jsonb;
  result jsonb;
begin
  insert into auth.users(id) values (actor), (content_actor);
  insert into public.admin_accounts(user_id) values (actor), (content_actor);
  insert into public.admin_permissions(user_id,permission) values (actor,'admissions'), (content_actor,'content');
  insert into public.cohorts(ordinal) values (9910) returning id into cohort;
  delete from public.recruitment_controls;
  insert into public.recruitment_controls(cohort_id,application_mode,starts_at,ends_at,designer_url,notification_url,passboard_mode)
    values (cohort,'auto',slot - interval '2 hours',slot,'https://example.com/designer','https://example.com/notify','auto');

  assert public.save_application_count_snapshot(slot,cohort,1,jsonb_build_object(
    'designer',jsonb_build_object('count',3,'readAt',statement_timestamp())
  ));
  assert public.application_count_backfill_window(actor,9910)->'existingHours' = jsonb_build_array(slot);
  snapshots := jsonb_build_array(
    jsonb_build_object('hourAt',earlier,'designer',0,'positions', '{"backend":0,"ios":0}'::jsonb,'unclassified',0),
    jsonb_build_object('hourAt',slot,'designer',99,'positions', '{"backend":0,"ios":0}'::jsonb,'unclassified',0)
  );
  assert public.save_application_count_backfill(actor,cohort,1,snapshots) = 1;
  assert public.save_application_count_backfill(actor,cohort,1,snapshots) = 0;
  assert exists (select 1 from public.admission_application_count_snapshots
    where cohort_id=cohort and hour_at=earlier and origin='backfill' and designer_count=0);
  result := public.read_application_count_snapshot(actor,9910);
  assert result->>'origin' = 'scheduled' and result#>>'{designer,count}' = '3';
  begin
    perform public.save_application_count_backfill(actor,cohort,2,snapshots);
    raise exception 'stale schedule unexpectedly stored counts';
  exception when serialization_failure then null;
  end;
  begin
    perform public.save_application_count_backfill(actor,cohort,1,jsonb_build_array(
      jsonb_set(snapshots->0,'{hourAt}',to_jsonb(slot + interval '1 hour'))
    ));
    raise exception 'future slot unexpectedly stored';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_application_count_backfill(content_actor,cohort,1,snapshots);
    raise exception 'content permission unexpectedly stored admissions counts';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('authenticated','public.save_application_count_backfill(uuid,bigint,integer,jsonb)','execute');
end $test$;
rollback;
