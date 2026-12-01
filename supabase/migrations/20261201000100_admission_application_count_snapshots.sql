create table public.admission_application_count_snapshots (
  cohort_id bigint not null references public.cohorts,
  hour_at timestamptz not null check (hour_at = date_trunc('hour', hour_at, 'UTC')),
  designer_count integer check (designer_count >= 0),
  designer_read_at timestamptz,
  developer_read_at timestamptz,
  backend_count integer check (backend_count >= 0),
  frontend_count integer check (frontend_count >= 0),
  android_count integer check (android_count >= 0),
  ios_count integer check (ios_count >= 0),
  react_native_count integer check (react_native_count >= 0),
  flutter_count integer check (flutter_count >= 0),
  unclassified_count integer check (unclassified_count >= 0),
  primary key (cohort_id, hour_at),
  check (designer_read_at is not null or developer_read_at is not null),
  check ((designer_count is null) = (designer_read_at is null)),
  check ((unclassified_count is null) = (developer_read_at is null)),
  check (developer_read_at is not null or num_nonnulls(
    backend_count, frontend_count, android_count, ios_count, react_native_count, flutter_count
  ) = 0)
);

alter table public.admission_application_count_snapshots enable row level security;
revoke all on public.admission_application_count_snapshots from public, anon, authenticated;
grant select, insert on public.admission_application_count_snapshots to service_role;

create function public.application_count_snapshot_target(selected_hour timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('cohortId', c.id, 'ordinal', c.ordinal, 'version', r.version)
  from public.recruitment_controls r
  join public.cohorts c on c.id = r.cohort_id
  where r.singleton
    and selected_hour = date_trunc('hour', statement_timestamp(), 'UTC')
    and selected_hour between r.starts_at and r.ends_at
    and not exists (
      select 1 from public.admission_application_count_snapshots s
      where s.cohort_id = c.id and s.hour_at = selected_hour
    )
$$;

create function public.save_application_count_snapshot(
  selected_hour timestamptz, selected_cohort bigint, expected_version integer, snapshot jsonb
) returns boolean language plpgsql set search_path = '' as $$
begin
  -- Hold the schedule version while committing the observation.
  perform 1 from public.recruitment_controls r
  where r.singleton and r.cohort_id = selected_cohort and r.version = expected_version
    and selected_hour between r.starts_at and r.ends_at
    and selected_hour = date_trunc('hour', statement_timestamp(), 'UTC')
  for share;
  if not found then return false; end if;

  insert into public.admission_application_count_snapshots (
    cohort_id, hour_at, designer_count, designer_read_at, developer_read_at,
    backend_count, frontend_count, android_count, ios_count, react_native_count, flutter_count, unclassified_count
  ) values (
    selected_cohort, selected_hour, (snapshot#>>'{designer,count}')::integer, (snapshot#>>'{designer,readAt}')::timestamptz,
    (snapshot#>>'{developer,readAt}')::timestamptz,
    (snapshot#>>'{developer,positions,backend}')::integer, (snapshot#>>'{developer,positions,frontend}')::integer,
    (snapshot#>>'{developer,positions,android}')::integer, (snapshot#>>'{developer,positions,ios}')::integer,
    (snapshot#>>'{developer,positions,reactNative}')::integer, (snapshot#>>'{developer,positions,flutter}')::integer,
    (snapshot#>>'{developer,unclassified}')::integer
  ) on conflict (cohort_id, hour_at) do nothing;
  return found;
end
$$;

create function public.read_application_count_snapshot(actor uuid, ordinal integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare snapshot jsonb;
begin
  perform public.require_admin(actor, 'admissions');
  select jsonb_build_object(
    'hourAt', s.hour_at,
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

revoke execute on function public.application_count_snapshot_target(timestamptz),
  public.save_application_count_snapshot(timestamptz,bigint,integer,jsonb),
  public.read_application_count_snapshot(uuid,integer) from public, anon, authenticated;
grant execute on function public.application_count_snapshot_target(timestamptz),
  public.save_application_count_snapshot(timestamptz,bigint,integer,jsonb),
  public.read_application_count_snapshot(uuid,integer) to service_role;
