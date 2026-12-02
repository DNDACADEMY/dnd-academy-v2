create index admin_audit_sitemap_publications
  on public.admin_audit (target, occurred_at)
  where operation in ('publish', 'unpublish', 'organizer.delete', 'home.publish');

create function public.published_sitemap_entries()
returns jsonb language sql stable set search_path = '' as $$
  with changes as (
    select target,
      max(occurred_at) filter (where operation = 'publish') as published_at,
      max(occurred_at) as changed_at
    from public.admin_audit
    where operation in ('publish', 'unpublish', 'organizer.delete')
      and target ~ '^(project|organizer|review)/[0-9]+$'
    group by target
  )
  select jsonb_build_object(
    'home', (
      select max(a.occurred_at)
      from public.home_state h
      join public.admin_audit a on a.target like 'home/%->' || h.published_id::text
      where a.operation = 'home.publish'
    ),
    'projectList', (select max(changed_at) from changes where target like 'project/%'),
    'organizerList', (select max(changed_at) from changes where target like 'organizer/%'),
    'reviewList', (select max(changed_at) from changes where target like 'review/%'),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.parent_id, 'lastModified', a.published_at) order by p.parent_id)
      from public.project_revisions p
      left join changes a on a.target = 'project/' || p.parent_id
      where p.state = 'published'
    ), '[]'::jsonb),
    'organizers', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.parent_id, 'lastModified', a.published_at) order by o.parent_id)
      from public.organizer_revisions o
      left join changes a on a.target = 'organizer/' || o.parent_id
      where o.state = 'published'
    ), '[]'::jsonb)
  )
$$;

revoke execute on function public.published_sitemap_entries() from public, anon, authenticated;
grant execute on function public.published_sitemap_entries() to service_role;
