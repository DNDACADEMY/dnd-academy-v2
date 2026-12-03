create index submission_link_team_history on public.content_submission_links (team_id, created_at desc)
  where team_id is not null;

create index submission_link_organizer_history on public.content_submission_links (created_at desc)
  where kind = 'organizer';

create function public.submission_pending_links(selected_cohort bigint)
returns table (id uuid, team_id uuid, created_at timestamptz)
language sql stable set search_path = '' as $$
  select l.id, l.team_id, l.created_at
  from (
    select link.id, link.team_id, link.created_at, link.organizer_id
    from public.submission_teams t
    join public.content_submission_links link on link.team_id = t.id
    where t.cohort_id = selected_cohort and link.submitted_at is not null and link.revoked_at is null
    union all
    select link.id, link.team_id, link.created_at, link.organizer_id
    from public.content_submission_links link
    where link.kind = 'organizer' and link.submitted_at is not null and link.revoked_at is null
  ) l
  join public.content_submission_drafts draft on draft.link_id = l.id
  left join public.organizers organizer on organizer.id = l.organizer_id
  where organizer.deleted_at is null
    and not exists (select 1 from public.content_submission_decisions d where d.link_id = l.id)
$$;

create function public.admin_submission_view(actor uuid, selected_view text, cohort_number integer default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  cohort bigint;
  cohorts jsonb;
  teams jsonb;
  links jsonb;
  pending_ids uuid[];
  waiting_count integer;
  base jsonb;
begin
  perform public.require_admin(actor, 'content');
  if selected_view is null or selected_view not in ('approvals', 'teams', 'organizers') then
    raise invalid_parameter_value;
  end if;

  select c.id into cohort from public.cohorts c
    where cohort_number is null or c.ordinal = cohort_number order by c.ordinal desc limit 1;
  base := jsonb_build_object('view', selected_view, 'cohortId', cohort);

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
  else
    select count(*) into waiting_count
    from public.submission_pending_links(cohort) p
    where not exists (
      select 1 from public.submission_publication_links pl
      join public.submission_publication_jobs j on j.id = pl.job_id and j.state in ('queued', 'processing')
      where pl.link_id = p.id
    );
    base := base || jsonb_build_object('waitingCount', waiting_count);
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
        else public.list_submission_publications(actor, pending_ids) end);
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

revoke execute on function public.submission_pending_links(bigint),
  public.admin_submission_view(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.submission_pending_links(bigint),
  public.admin_submission_view(uuid,text,integer) to service_role;
