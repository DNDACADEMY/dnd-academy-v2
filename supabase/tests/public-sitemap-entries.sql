\set ON_ERROR_STOP on
begin;

do $test$
declare
  cohort bigint;
  data jsonb;
  edited_at timestamptz := '2026-12-02 13:00:00+09';
  actor uuid := gen_random_uuid();
begin
  insert into public.cohorts (ordinal) values (9930) returning id into cohort;
  insert into public.projects (id) values (9930), (9931), (9932);
  insert into public.project_revisions (parent_id, version, state, name, title, description, cohort_id)
    values (9930, 1, 'published', 'Imported without history', 'Title', 'Body', cohort),
           (9931, 1, 'published', 'Edited', 'Title', 'Body', cohort),
           (9932, 1, 'draft', 'Private draft', 'Title', 'Body', cohort);
  insert into public.admin_audit (actor, occurred_at, operation, target)
    values (actor, edited_at - interval '1 day', 'publish', 'project/9931'),
           (actor, edited_at, 'publish', 'project/9931'),
           (actor, edited_at + interval '1 day', 'save', 'project/9931'),
           (actor, edited_at + interval '2 days', 'unpublish', 'project/9932');

  data := public.published_sitemap_entries();
  assert data->'projects' @> '[{"id": 9930, "lastModified": null}]'::jsonb;
  assert not data->'projects' @> '[{"id": 9932}]'::jsonb;
  assert (select (item->>'lastModified')::timestamptz = edited_at
    from jsonb_array_elements(data->'projects') item where item->>'id' = '9931');
  assert (data->>'projectList')::timestamptz = edited_at + interval '2 days';
  assert not has_function_privilege('authenticated', 'public.published_sitemap_entries()', 'execute');
end $test$;

rollback;
