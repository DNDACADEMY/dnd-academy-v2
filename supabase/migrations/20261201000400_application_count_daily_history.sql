create function public.read_application_count_daily_history(actor uuid, ordinal integer, through_day date)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare days jsonb;
begin
  perform public.require_admin(actor, 'admissions');

  -- Read one bounded index range and retain each Korean day's latest snapshot.
  select coalesce(jsonb_agg(jsonb_build_object(
    'hourAt', s.hour_at, 'origin', s.origin, 'designer', s.designer_count,
    'positions', jsonb_strip_nulls(jsonb_build_object('backend', s.backend_count,
      'frontend', s.frontend_count, 'android', s.android_count, 'ios', s.ios_count,
      'reactNative', s.react_native_count, 'flutter', s.flutter_count)),
    'unclassified', s.unclassified_count
  ) order by s.hour_at desc), '[]'::jsonb) into days
  from (
    select distinct on (local_day)
      snapshots.hour_at, snapshots.origin, snapshots.designer_count,
      snapshots.backend_count, snapshots.frontend_count, snapshots.android_count, snapshots.ios_count,
      snapshots.react_native_count, snapshots.flutter_count, snapshots.unclassified_count,
      (snapshots.hour_at at time zone 'Asia/Seoul')::date as local_day
    from public.cohorts c
    join public.admission_application_count_snapshots snapshots on snapshots.cohort_id = c.id
    where c.ordinal = read_application_count_daily_history.ordinal
      and snapshots.hour_at >= ((through_day - 30)::timestamp at time zone 'Asia/Seoul')
      and snapshots.hour_at < ((through_day + 1)::timestamp at time zone 'Asia/Seoul')
    order by local_day, snapshots.hour_at desc
  ) s;
  return days;
end
$$;

revoke execute on function public.read_application_count_daily_history(uuid,integer,date) from public, anon, authenticated;
grant execute on function public.read_application_count_daily_history(uuid,integer,date) to service_role;
