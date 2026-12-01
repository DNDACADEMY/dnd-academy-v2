alter table public.admission_application_count_snapshots
  add column origin text not null default 'scheduled' check (origin in ('scheduled', 'backfill'));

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


create function public.read_application_count_history(actor uuid, ordinal integer, selected_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare slots jsonb;
begin
  perform public.require_admin(actor, 'admissions');
  select coalesce(jsonb_agg(jsonb_build_object(
    'hourAt', s.hour_at, 'origin', s.origin, 'designer', s.designer_count,
    'positions', jsonb_strip_nulls(jsonb_build_object('backend', s.backend_count,
      'frontend', s.frontend_count, 'android', s.android_count, 'ios', s.ios_count,
      'reactNative', s.react_native_count, 'flutter', s.flutter_count)),
    'unclassified', s.unclassified_count
  ) order by s.hour_at desc), '[]'::jsonb) into slots
  from public.cohorts c
  join public.admission_application_count_snapshots s on s.cohort_id = c.id
  where c.ordinal = read_application_count_history.ordinal
    and s.hour_at >= (selected_day::timestamp at time zone 'Asia/Seoul')
    and s.hour_at < ((selected_day + 1)::timestamp at time zone 'Asia/Seoul');
  return slots;
end
$$;

revoke execute on function public.read_application_count_history(uuid,integer,date) from public, anon, authenticated;
grant execute on function public.read_application_count_history(uuid,integer,date) to service_role;
