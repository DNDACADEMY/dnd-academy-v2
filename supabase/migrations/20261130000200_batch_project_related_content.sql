create or replace function public.published_project_related(selected_id integer)
returns jsonb language sql stable set search_path = '' as $$
  with selected as (
    select project.parent_id, project.cohort_id, cohort.ordinal
    from public.project_revisions project
    join public.cohorts cohort on cohort.id = project.cohort_id
    where project.parent_id = selected_id and project.state = 'published'
  ), related_projects as (
    select project.parent_id, project.name, project.title, project.legacy_thumbnail, project.thumbnail_id,
      coalesce(jsonb_agg(skill.label order by entry.ordinal)
        filter (where skill.id is not null), '[]'::jsonb) as skills
    from selected
    join public.project_revisions project on project.cohort_id = selected.cohort_id
      and project.state = 'published' and project.parent_id <> selected.parent_id
    left join public.project_revision_skills entry on entry.revision_id = project.id
    left join public.skills skill on skill.id = entry.skill_id
    group by project.id
  ), related_reviews as (
    select review.id, review.parent_id, review.edit_number, review.name, review.position, review.body,
      review.cohort_id, review.project_id, review.original_project_name,
      coalesce(jsonb_agg(jsonb_build_object('kind', link.kind, 'url', link.url) order by link.ordinal)
        filter (where link.revision_id is not null), '[]'::jsonb) as links
    from selected
    join public.review_revisions review on review.project_id = selected.parent_id and review.state = 'published'
    left join public.review_revision_links link on link.revision_id = review.id
    group by review.id
  )
  select jsonb_build_object(
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', project.parent_id, 'cohort', selected.ordinal, 'name', project.name, 'title', project.title,
        'legacyThumbnail', project.legacy_thumbnail, 'objectKey', thumbnail.object_key,
        'skill', project.skills
      ) order by project.parent_id)
      from related_projects project
      left join public.media_assets thumbnail
        on thumbnail.id = project.thumbnail_id and thumbnail.bucket = 'cms-public' and thumbnail.ready
    ), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', review.parent_id, 'editNumber', review.edit_number, 'revisionId', review.id,
        'name', review.name, 'position', review.position, 'description', review.body, 'cohort', cohort.ordinal,
        'projectId', review.project_id, 'originalProjectName', review.original_project_name, 'links', review.links
      ) order by cohort.ordinal desc nulls last, review.parent_id)
      from related_reviews review
      left join public.cohorts cohort on cohort.id = review.cohort_id
    ), '[]'::jsonb)
  )
  from selected
$$;
