create function public.submission_waiting_summary(selected_cohort bigint)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'total', count(*),
    'project', count(*) filter (where l.kind = 'project'),
    'review', count(*) filter (where l.kind = 'review'),
    'organizer', count(*) filter (where l.kind = 'organizer'))
  from public.submission_pending_links(selected_cohort) p
  join public.content_submission_links l on l.id = p.id
  where not exists (
    select 1 from public.submission_publication_links pl
    join public.submission_publication_jobs j on j.id = pl.job_id and j.state in ('queued', 'processing')
    where pl.link_id = p.id
  )
$$;

create function public.admin_submission_waiting_summary(actor uuid, selected_cohort bigint)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  return public.submission_waiting_summary(selected_cohort);
end
$$;

-- Keep approval rows, publication states, and counts on the view's read snapshot.
create function public.submission_publications_data(link_ids uuid[])
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'state', j.state, 'linkIds',
    (select jsonb_agg(l.link_id order by l.link_id) from public.submission_publication_links l where l.job_id = j.id))
    order by j.created_at desc), '[]'::jsonb)
  from public.submission_publication_jobs j
  where j.state <> 'published' and exists (
    select 1 from public.submission_publication_links l where l.job_id = j.id and l.link_id = any(link_ids)
  )
$$;

create or replace function public.list_submission_publications(actor uuid, link_ids uuid[])
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  return public.submission_publications_data(link_ids);
end
$$;

create or replace function public.admin_submission_view(actor uuid, selected_view text, cohort_number integer default null)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cohort bigint;
  cohorts jsonb;
  teams jsonb;
  links jsonb;
  pending_ids uuid[];
  base jsonb;
begin
  perform public.require_admin(actor, 'content');
  if selected_view is null or selected_view not in ('approvals', 'teams', 'organizers') then
    raise invalid_parameter_value;
  end if;

  select c.id into cohort from public.cohorts c
    where cohort_number is null or c.ordinal = cohort_number order by c.ordinal desc limit 1;
  base := jsonb_build_object('view', selected_view, 'cohortId', cohort,
    'waitingCount', public.submission_waiting_summary(cohort)->'total');

  if selected_view = 'approvals' then
    with pending as materialized (
      select * from public.submission_pending_links(cohort)
    )
    select
      coalesce(array_agg(p.id), '{}'::uuid[]),
      coalesce(jsonb_agg(public.submission_link_data(p.id) order by p.created_at desc, p.id desc), '[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'projectId', t.project_id)
        order by t.number)
        from public.submission_teams t
        where t.cohort_id = cohort and exists (select 1 from pending where team_id = t.id)), '[]'::jsonb)
      into pending_ids, links, teams from pending p;
  end if;

  if selected_view = 'organizers' then
    select coalesce(jsonb_agg(public.submission_link_data(l.id) order by l.created_at desc, l.id desc), '[]'::jsonb)
      into links from public.content_submission_links l where l.kind = 'organizer';
    return base || jsonb_build_object('links', links);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'ordinal', ordinal) order by ordinal desc), '[]'::jsonb)
    into cohorts from public.cohorts;
  if selected_view = 'approvals' then
    return base || jsonb_build_object('cohorts', cohorts, 'teams', teams, 'links', links,
      'jobs', case when cardinality(pending_ids) = 0 then '[]'::jsonb
        else public.submission_publications_data(pending_ids) end);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'projectId', t.project_id,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'position', m.position)
      order by m.name, m.id) from public.submission_team_members m where m.team_id = t.id), '[]'::jsonb))
    order by t.number), '[]'::jsonb) into teams
    from public.submission_teams t where t.cohort_id = cohort;
  select coalesce(jsonb_agg(public.submission_link_data(l.id) order by l.created_at desc, l.id desc), '[]'::jsonb)
    into links from public.submission_teams t
    join public.content_submission_links l on l.team_id = t.id where t.cohort_id = cohort;
  return base || jsonb_build_object('cohorts', cohorts, 'teams', teams, 'links', links);
end
$$;

revoke execute on function public.submission_waiting_summary(bigint),
  public.submission_publications_data(uuid[]),
  public.admin_submission_waiting_summary(uuid,bigint) from public, anon, authenticated;
grant execute on function public.submission_waiting_summary(bigint),
  public.submission_publications_data(uuid[]),
  public.admin_submission_waiting_summary(uuid,bigint) to service_role;
