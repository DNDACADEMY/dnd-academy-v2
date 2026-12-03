-- Keep the active-row contract for homepage, snapshots and Slack workers.
alter table public.recruitment_controls
  drop constraint recruitment_controls_pkey,
  drop constraint recruitment_controls_singleton_check,
  alter column singleton set default false,
  add primary key (cohort_id);

create unique index recruitment_controls_active
  on public.recruitment_controls (singleton) where singleton;

create function public.recruitment_settings_for(target_cohort bigint) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('version', r.version, 'cohortId', c.id, 'cohort', c.ordinal,
    'applicationMode', r.application_mode, 'startsAt', r.starts_at, 'endsAt', r.ends_at,
    'developerUrl', r.developer_url, 'designerUrl', r.designer_url, 'notificationUrl', r.notification_url,
    'passboardMode', r.passboard_mode,
    'announcement', case when e.id is not null
      then jsonb_build_object('startsAt', e.starts_at, 'endsAt', e.ends_at, 'ready', e.ready) end)
  from public.recruitment_controls r join public.cohorts c on c.id = r.cohort_id
  left join public.admission_events e on e.cohort_id = c.id and e.is_current
  where r.cohort_id = target_cohort
$$;

create or replace function public.recruitment_controls_data() returns jsonb
language sql stable set search_path = '' as $$
  select public.recruitment_settings_for(cohort_id) from public.recruitment_controls where singleton
$$;

create function public.save_cohort_recruitment(actor uuid, expected_version integer, input jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  target bigint := (input->>'cohortId')::bigint;
  current_version integer;
begin
  perform public.require_admin(actor, 'admissions');
  perform pg_catalog.pg_advisory_xact_lock(925041, 16);
  select version into current_version from public.recruitment_controls where cohort_id = target;
  if current_version is distinct from expected_version then raise serialization_failure; end if;

  insert into public.recruitment_controls as r(cohort_id, application_mode, starts_at, ends_at,
    developer_url, designer_url, notification_url, passboard_mode)
  values (target, input->>'applicationMode', (input->>'startsAt')::timestamptz,
    (input->>'endsAt')::timestamptz, input->>'developerUrl', input->>'designerUrl',
    input->>'notificationUrl', input->>'passboardMode')
  on conflict (cohort_id) do update set version = r.version + 1,
    application_mode = excluded.application_mode, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
    developer_url = excluded.developer_url, designer_url = excluded.designer_url,
    notification_url = excluded.notification_url, passboard_mode = excluded.passboard_mode;

  insert into public.admin_audit(actor,operation,target)
    values(actor,'recruitment.controls','cohort/' || target);
  return public.recruitment_settings_for(target);
end $$;

create function public.activate_cohort_recruitment(
  actor uuid, target_cohort bigint, expected_version integer, expected_active_cohort bigint
) returns jsonb language plpgsql set search_path = '' as $$
declare
  active_cohort bigint;
  next_version integer;
begin
  perform public.require_admin(actor, 'admissions');
  perform pg_catalog.pg_advisory_xact_lock(925041, 16);
  select cohort_id into active_cohort from public.recruitment_controls where singleton;
  select version into next_version from public.recruitment_controls where cohort_id = target_cohort;
  if next_version is null or next_version is distinct from expected_version
    or active_cohort is distinct from expected_active_cohort then
    raise serialization_failure;
  end if;

  if active_cohort is distinct from target_cohort then
    update public.recruitment_controls set singleton = false, version = version + 1 where singleton;
    update public.recruitment_controls set singleton = true, version = version + 1 where cohort_id = target_cohort;
    insert into public.admin_audit(actor,operation,target)
      values(actor,'recruitment.activate','cohort/' || target_cohort);
  end if;
  return public.recruitment_settings_for(target_cohort);
end $$;

-- Keep previous deployments able to edit the active cohort during rollout or rollback.
create or replace function public.write_recruitment_controls(actor uuid, expected_version integer, input jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  perform pg_catalog.pg_advisory_xact_lock(925041, 16);
  if not exists (select 1 from public.recruitment_controls where singleton and cohort_id = (input->>'cohortId')::bigint) then
    raise serialization_failure;
  end if;
  return public.save_cohort_recruitment(actor, expected_version, input);
end $$;

revoke execute on function public.recruitment_settings_for(bigint),
  public.save_cohort_recruitment(uuid,integer,jsonb),
  public.activate_cohort_recruitment(uuid,bigint,integer,bigint) from public, anon, authenticated;
grant execute on function public.recruitment_settings_for(bigint),
  public.save_cohort_recruitment(uuid,integer,jsonb),
  public.activate_cohort_recruitment(uuid,bigint,integer,bigint) to service_role;
