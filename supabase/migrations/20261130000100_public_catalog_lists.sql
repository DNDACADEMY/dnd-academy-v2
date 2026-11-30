-- Count all published facets independently of the filtered card joins.
create function public.published_project_list(selected_flag text default null)
returns jsonb language sql stable set search_path = '' as $$
  with cards as (
    select project.parent_id, project.name, project.title, project.legacy_thumbnail, project.thumbnail_id,
      cohort.ordinal,
      coalesce(jsonb_agg(skill.label order by entry.ordinal) filter (where skill.id is not null), '[]'::jsonb) as skills
    from public.cohorts cohort
    join public.project_revisions project on project.cohort_id = cohort.id and project.state = 'published'
    left join public.project_revision_skills entry on entry.revision_id = project.id
    left join public.skills skill on skill.id = entry.skill_id
    where selected_flag is null or cohort.ordinal::text || '기' = selected_flag
    group by project.id, cohort.ordinal
  )
  select jsonb_build_object(
    'counts', coalesce((
      select jsonb_object_agg(cohort.ordinal::text || '기', totals.total)
      from (
        select cohort_id, count(*) as total from public.project_revisions
        where state = 'published' group by cohort_id
      ) totals join public.cohorts cohort on cohort.id = totals.cohort_id
    ), '{}'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', project.parent_id, 'flag', project.ordinal::text || '기',
        'name', project.name, 'title', project.title, 'legacyThumbnail', project.legacy_thumbnail,
        'objectKey', thumbnail.object_key, 'skill', project.skills
      ) order by project.ordinal desc, project.parent_id)
      from cards project
      left join public.media_assets thumbnail
        on thumbnail.id = project.thumbnail_id and thumbnail.bucket = 'cms-public' and thumbnail.ready
    ), '[]'::jsonb)
  )
$$;

create function public.published_review_list(selected_position text default null)
returns jsonb language sql stable set search_path = '' as $$
  with cards as (
    select review.parent_id, review.name, review.position, review.body, review.cohort_id, review.project_id,
      coalesce(jsonb_agg(jsonb_build_object('kind', link.kind, 'url', link.url) order by link.ordinal)
        filter (where link.revision_id is not null), '[]'::jsonb) as links
    from public.review_revisions review
    left join public.review_revision_links link on link.revision_id = review.id and lower(link.kind) <> 'email'
    where review.state = 'published' and (selected_position is null or review.position = selected_position)
    group by review.id
  )
  select jsonb_build_object(
    'counts', coalesce((
      select jsonb_object_agg(position, total)
      from (select position, count(*) as total from public.review_revisions where state = 'published' group by position) totals
    ), '{}'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', review.parent_id, 'name', review.name, 'position', review.position, 'review', review.body,
        'projectId', project.parent_id, 'links', review.links
      ) order by cohort.ordinal desc nulls last, review.parent_id)
      from cards review
      left join public.cohorts cohort on cohort.id = review.cohort_id
      left join public.project_revisions project on project.parent_id = review.project_id and project.state = 'published'
    ), '[]'::jsonb)
  )
$$;

create function public.published_project_ids()
returns integer[] language sql stable set search_path = '' as $$
  select coalesce(array_agg(project.parent_id order by cohort.ordinal desc, project.parent_id), '{}'::integer[])
  from public.project_revisions project
  join public.cohorts cohort on cohort.id = project.cohort_id
  where project.state = 'published'
$$;

revoke execute on function public.published_project_list(text), public.published_review_list(text),
  public.published_project_ids() from public, anon, authenticated;
grant execute on function public.published_project_list(text), public.published_review_list(text),
  public.published_project_ids() to service_role;
