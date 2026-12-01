alter table public.admission_application_count_snapshots
  add column origin text not null default 'scheduled' check (origin in ('scheduled', 'backfill'));

create function public.application_count_backfill_window(actor uuid, ordinal integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare result jsonb;
begin
  perform public.require_admin(actor, 'admissions');
  select jsonb_build_object(
    'cohortId', c.id, 'version', r.version, 'startsAt', r.starts_at, 'endsAt', r.ends_at,
    'cutoff', date_trunc('hour', least(r.ends_at, statement_timestamp()), 'UTC'),
    'existingHours', coalesce((
      select jsonb_agg(s.hour_at order by s.hour_at)
      from public.admission_application_count_snapshots s
      where s.cohort_id = c.id and s.hour_at between r.starts_at and r.ends_at
    ), '[]'::jsonb)
  ) into result
  from public.recruitment_controls r
  join public.cohorts c on c.id = r.cohort_id
  where r.singleton and c.ordinal = application_count_backfill_window.ordinal;
  return result;
end
$$;

create function public.save_application_count_backfill(
  actor uuid, selected_cohort bigint, expected_version integer, snapshots jsonb
) returns integer language plpgsql set search_path = '' as $$
declare
  starts_at timestamptz;
  cutoff timestamptz;
  inserted integer;
begin
  perform public.require_admin(actor, 'admissions');
  select r.starts_at, least(r.ends_at, statement_timestamp()) into starts_at, cutoff
  from public.recruitment_controls r
  where r.singleton and r.cohort_id = selected_cohort and r.version = expected_version
  for share;
  if not found then raise serialization_failure; end if;

  if exists (
    select 1 from jsonb_array_elements(snapshots) as item
    where (item->>'hourAt')::timestamptz not between starts_at and cutoff
  ) then raise invalid_parameter_value; end if;

  insert into public.admission_application_count_snapshots (
    cohort_id, hour_at, designer_count, designer_read_at, developer_read_at, backend_count,
    frontend_count, android_count, ios_count, react_native_count, flutter_count, unclassified_count, origin
  )
  select selected_cohort, (item->>'hourAt')::timestamptz, (item->>'designer')::integer,
    statement_timestamp(), statement_timestamp(), (item#>>'{positions,backend}')::integer,
    (item#>>'{positions,frontend}')::integer, (item#>>'{positions,android}')::integer,
    (item#>>'{positions,ios}')::integer, (item#>>'{positions,reactNative}')::integer,
    (item#>>'{positions,flutter}')::integer, (item->>'unclassified')::integer, 'backfill'
  from jsonb_array_elements(snapshots) as item
  order by (item->>'hourAt')::timestamptz
  on conflict (cohort_id, hour_at) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end
$$;

revoke execute on function public.application_count_backfill_window(uuid,integer),
  public.save_application_count_backfill(uuid,bigint,integer,jsonb) from public, anon, authenticated;
grant execute on function public.application_count_backfill_window(uuid,integer),
  public.save_application_count_backfill(uuid,bigint,integer,jsonb) to service_role;

create or replace function public.read_application_count_snapshot(actor uuid, ordinal integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare snapshot jsonb;
begin
  perform public.require_admin(actor, 'admissions');
  select jsonb_build_object(
    'hourAt', s.hour_at, 'origin', s.origin,
    'designer', case when s.designer_read_at is not null then jsonb_build_object(
      'count', s.designer_count, 'readAt', s.designer_read_at
    ) end,
    'developer', case when s.developer_read_at is not null then jsonb_build_object(
      'readAt', s.developer_read_at,
      'unclassified', s.unclassified_count,
      'positions', jsonb_strip_nulls(jsonb_build_object('backend', s.backend_count,
        'frontend', s.frontend_count, 'android', s.android_count, 'ios', s.ios_count,
        'reactNative', s.react_native_count, 'flutter', s.flutter_count))
    ) end
  ) into snapshot
  from public.cohorts c
  join public.admission_application_count_snapshots s on s.cohort_id = c.id
  where c.ordinal = read_application_count_snapshot.ordinal
  order by s.hour_at desc limit 1;
  return snapshot;
end
$$;
