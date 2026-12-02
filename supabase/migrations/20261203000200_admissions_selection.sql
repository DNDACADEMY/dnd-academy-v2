create function public.admissions_selection(actor uuid, scope text, selected_event bigint, selected_applicant bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare
  selection jsonb;
begin
  perform public.require_admin(actor, 'admissions');
  case scope
    when 'cohorts' then
      return coalesce((select jsonb_agg(c order by c.ordinal desc) from public.cohorts c), '[]'::jsonb);
    when 'event' then
      select jsonb_build_object('event', e, 'currentEventId', (
        select current_event.id from public.admission_events current_event where current_event.is_current
      )) into strict selection from public.admission_events e where e.id = selected_event;
      return selection;
    when 'result' then
      return (select jsonb_build_object('id', a.id, 'position', a.position, 'status', r.status)
        from public.admission_events e
        join public.applications a on a.id = selected_applicant and a.cohort_id = e.cohort_id
        left join public.application_results r on r.event_id = e.id and r.application_id = a.id
        where e.id = selected_event);
    else raise invalid_parameter_value;
  end case;
end $$;

revoke execute on function public.admissions_selection(uuid,text,bigint,bigint) from public, anon, authenticated;
grant execute on function public.admissions_selection(uuid,text,bigint,bigint) to service_role;
