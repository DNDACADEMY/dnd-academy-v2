-- Derive the displayed state and the filter from the same row projection.
create view public.submission_link_rows with (security_invoker = true) as
  select l.id, l.kind, l.created_at, l.label, status.state,
    jsonb_build_object(
      'id', l.id, 'kind', l.kind, 'label', l.label, 'teamId', l.team_id,
      'memberId', l.member_id, 'targetId', coalesce(l.project_id,l.review_id,l.organizer_id),
      'expiresAt', l.expires_at, 'version', d.version, 'savedAt', d.saved_at,
      'state', status.state, 'cohort', c.ordinal, 'teamNumber', t.number, 'publishedId', decision.content_id
    ) as data
  from public.content_submission_links l
  join public.content_submission_drafts d on d.link_id = l.id
  left join public.organizers o on o.id = l.organizer_id
  left join public.submission_teams t on t.id = l.team_id
  left join public.cohorts c on c.id = t.cohort_id
  left join public.content_submission_decisions decision on decision.link_id = l.id
  cross join lateral (select case
    when decision.approved then 'published' when decision.approved = false then 'rejected'
    when l.revoked_at is not null or o.deleted_at is not null then 'revoked'
    when l.submitted_at is not null then 'submitted'
    when l.expires_at <= statement_timestamp() then 'expired'
    when d.version > 0 then 'editing' else 'issued' end as state) status;

create or replace function public.submission_link_data(selected_link uuid) returns jsonb
language sql stable set search_path = '' as $$
  select data from public.submission_link_rows where id = selected_link
$$;

-- Pending candidates still include active publication jobs for the approval UI.
-- Use the same waiting rule for the sidebar/dashboard summary and the approval list.
create function public.submission_pending_status(selected_cohort bigint)
returns table (id uuid, team_id uuid, created_at timestamptz, kind public.content_kind, waiting boolean)
language sql stable set search_path = '' as $$
  select l.id, l.team_id, l.created_at, l.kind, not exists (
    select 1 from public.submission_publication_links pl
    join public.submission_publication_jobs j on j.id = pl.job_id and j.state in ('queued', 'processing')
    where pl.link_id = l.id
  )
  from (
    select link.id, link.team_id, link.created_at, link.kind, link.organizer_id
    from public.submission_teams t
    join public.content_submission_links link on link.team_id = t.id
    where t.cohort_id = selected_cohort and link.submitted_at is not null and link.revoked_at is null
    union all
    select link.id, link.team_id, link.created_at, link.kind, link.organizer_id
    from public.content_submission_links link
    where link.kind = 'organizer' and link.submitted_at is not null and link.revoked_at is null
  ) l
  join public.content_submission_drafts draft on draft.link_id = l.id
  left join public.organizers organizer on organizer.id = l.organizer_id
  where organizer.deleted_at is null
    and not exists (select 1 from public.content_submission_decisions d where d.link_id = l.id)
$$;

create or replace function public.submission_pending_links(selected_cohort bigint)
returns table (id uuid, team_id uuid, created_at timestamptz)
language sql stable set search_path = '' as $$
  select id, team_id, created_at from public.submission_pending_status(selected_cohort)
$$;

create or replace function public.submission_waiting_summary(selected_cohort bigint)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'total', count(*),
    'project', count(*) filter (where kind = 'project'),
    'review', count(*) filter (where kind = 'review'),
    'organizer', count(*) filter (where kind = 'organizer'))
  from public.submission_pending_status(selected_cohort)
  where waiting
$$;

create function public.admin_organizer_submission_history(actor uuid, cohort_number integer default null,
  search_label text default null, search_state text default null,
  before_at timestamptz default null, before_id uuid default null)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cohort bigint;
  term text := nullif(lower(normalize(btrim(search_label))), '');
  page_size constant integer := 50;
  history jsonb;
  next_cursor jsonb;
begin
  if not exists (select 1 from public.cms_permissions(actor) as permission where permission = 'content') then
    raise insufficient_privilege;
  end if;
  if (before_at is null) <> (before_id is null)
    or (search_state is not null and search_state not in ('issued', 'editing', 'expired', 'revoked',
      'submitted', 'published', 'rejected')) then
    raise invalid_parameter_value;
  end if;

  select c.id into cohort from public.cohorts c
    where cohort_number is null or c.ordinal = cohort_number order by c.ordinal desc limit 1;

  with page as materialized (
    select r.id, r.created_at
    from public.submission_link_rows r
    where r.kind = 'organizer'
      and (r.created_at, r.id) < (coalesce(before_at, 'infinity'::timestamptz),
        coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
      and (term is null or strpos(lower(normalize(r.label)), term) > 0)
      and (search_state is null or r.state = search_state)
    order by r.created_at desc, r.id desc
    limit page_size + 1
  ), visible as (
    select * from page order by created_at desc, id desc limit page_size
  )
  select coalesce(jsonb_agg(r.data order by v.created_at desc, v.id desc), '[]'::jsonb),
    case when (select count(*) from page) > page_size then (
      select jsonb_build_object('at', created_at, 'id', id)
      from visible order by created_at asc, id asc limit 1
    ) end
  into history, next_cursor from visible v join public.submission_link_rows r on r.id = v.id;

  return jsonb_build_object('view', 'organizers', 'cohortId', cohort,
    'waitingCount', public.submission_waiting_summary(cohort)->'total',
    'links', history, 'nextCursor', next_cursor);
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
  waiting_count bigint;
  base jsonb;
begin
  if not exists (select 1 from public.cms_permissions(actor) as permission where permission = 'content') then
    raise insufficient_privilege;
  end if;
  if selected_view is null or selected_view not in ('approvals', 'teams', 'organizers') then
    raise invalid_parameter_value;
  end if;

  select c.id into cohort from public.cohorts c
    where cohort_number is null or c.ordinal = cohort_number order by c.ordinal desc limit 1;
  base := jsonb_build_object('view', selected_view, 'cohortId', cohort);

  if selected_view = 'approvals' then
    with pending as materialized (
      select * from public.submission_pending_status(cohort)
    )
    select
      count(*) filter (where p.waiting),
      coalesce(array_agg(p.id), '{}'::uuid[]),
      coalesce(jsonb_agg(public.submission_link_data(p.id) order by p.created_at desc, p.id desc), '[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'projectId', t.project_id)
        order by t.number)
        from public.submission_teams t
        where t.cohort_id = cohort and exists (select 1 from pending where team_id = t.id)), '[]'::jsonb)
      into waiting_count, pending_ids, links, teams from pending p;
  else
    waiting_count := (public.submission_waiting_summary(cohort)->>'total')::bigint;
  end if;
  base := base || jsonb_build_object('waitingCount', waiting_count);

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

revoke all on public.submission_link_rows from public, anon, authenticated;
grant select on public.submission_link_rows to service_role;
revoke execute on function public.submission_pending_status(bigint),
  public.admin_organizer_submission_history(uuid, integer, text, text, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.submission_pending_status(bigint),
  public.admin_organizer_submission_history(uuid, integer, text, text, timestamptz, uuid) to service_role;
