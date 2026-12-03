\set ON_ERROR_STOP on
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  content_actor uuid := gen_random_uuid();
  target bigint;
  original jsonb := public.recruitment_controls_data();
  original_event jsonb := public.current_admission();
  active_cohort bigint := (original->>'cohortId')::bigint;
  config jsonb;
  saved jsonb;
  switched jsonb;
  snapshot jsonb;
begin
  insert into auth.users(id) values(actor), (content_actor);
  insert into public.admin_accounts(user_id) values(actor), (content_actor);
  insert into public.admin_permissions values(actor,'admissions'), (content_actor,'content');
  if original is null then
    insert into public.cohorts(ordinal) values (19986) returning id into active_cohort;
    saved := public.save_cohort_recruitment(actor, null, jsonb_build_object(
      'cohortId', active_cohort, 'applicationMode', 'hidden',
      'startsAt', statement_timestamp() - interval '2 days',
      'endsAt', statement_timestamp() - interval '1 day',
      'notificationUrl', 'https://example.com/previous', 'passboardMode', 'hidden'));
    original := public.activate_cohort_recruitment(actor, active_cohort, (saved->>'version')::integer, null);
  end if;
  insert into public.cohorts(ordinal) values (9987) returning id into target;
  config := jsonb_build_object('cohortId', target, 'applicationMode', 'open',
    'startsAt', statement_timestamp() - interval '1 day', 'endsAt', statement_timestamp() + interval '1 day',
    'developerUrl', 'https://example.com/development', 'notificationUrl', 'https://example.com/notify',
    'passboardMode', 'visible');

  begin
    perform public.save_cohort_recruitment(content_actor, null, config);
    raise exception 'content-only account changed recruitment settings';
  exception when insufficient_privilege then null;
  end;

  saved := public.save_cohort_recruitment(actor, null, config);
  assert (saved->>'cohortId')::bigint = target;
  assert saved->>'designerUrl' is null and saved->>'passboardMode' = 'visible';
  assert saved->'announcement' = 'null'::jsonb;
  assert public.recruitment_controls_data() = original, 'staging changed the homepage';
  assert public.recruitment_settings_for(target) = saved;
  assert public.current_admission() is not distinct from original_event, 'staging changed Passboard';

  begin
    perform public.save_cohort_recruitment(actor, null, config);
    raise exception 'stale update was accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform public.save_cohort_recruitment(actor, (saved->>'version')::integer, config - 'developerUrl');
    raise exception 'open without application forms was accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.activate_cohort_recruitment(content_actor, target, (saved->>'version')::integer, active_cohort);
    raise exception 'content-only account activated a cohort';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.activate_cohort_recruitment(actor, target, (saved->>'version')::integer, target);
    raise exception 'activation accepted a stale active cohort';
  exception when serialization_failure then null;
  end;

  switched := public.activate_cohort_recruitment(actor, target, (saved->>'version')::integer, active_cohort);
  assert public.recruitment_controls_data() = switched;
  assert (switched->>'version')::integer > (saved->>'version')::integer;
  assert (public.recruitment_settings_for(active_cohort) - 'version') = (original - 'version'),
    'activation altered the previous cohort settings';
  assert (select count(*) from public.recruitment_controls where singleton) = 1;
  assert public.current_admission() is not distinct from original_event, 'activation changed Passboard';
  snapshot := public.application_count_snapshot_target(date_trunc('hour', statement_timestamp(), 'UTC'));
  assert (snapshot->>'cohortId')::bigint = target, 'hourly snapshot did not follow the active cohort';
  assert (snapshot->>'version')::integer = (switched->>'version')::integer;

  saved := public.write_recruitment_controls(actor, (switched->>'version')::integer, config);
  assert saved = public.recruitment_controls_data(), 'old application release cannot edit the active cohort';
  assert not has_function_privilege('anon', 'public.recruitment_settings_for(bigint)', 'execute');
  assert not has_function_privilege('authenticated', 'public.activate_cohort_recruitment(uuid,bigint,integer,bigint)', 'execute');
end $test$;
rollback;
