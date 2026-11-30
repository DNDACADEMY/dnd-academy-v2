\set ON_ERROR_STOP on
begin;
do $test$
declare
  older bigint;
  newer bigint;
  project_revision bigint;
  review_revision bigint;
  first_skill bigint;
  second_skill bigint;
  result jsonb;
begin
  assert public.published_project_list()->'cards' = '[]'::jsonb;
  assert public.published_review_list()->'counts' = '{}'::jsonb;

  insert into public.cohorts(ordinal) values (9001) returning id into older;
  insert into public.cohorts(ordinal) values (9002) returning id into newer;
  insert into public.projects(id) values (0), (9001), (9002), (9003);
  insert into public.project_revisions(parent_id,version,state,name,title,description,cohort_id,legacy_thumbnail)
  values
    (0,1,'published','First','Title','Detail only',newer,'https://assets.dnd.ac/fixture.webp'),
    (9001,1,'published','Older','Title','Detail only',older,null),
    (9002,1,'draft','Hidden','Title','Detail only',newer,null),
    (9003,1,'published','Second','Title','Detail only',newer,null);
  select id into strict project_revision from public.project_revisions where parent_id=0;
  insert into public.skills(label) values ('First skill') returning id into first_skill;
  insert into public.skills(label) values ('Second skill') returning id into second_skill;
  insert into public.project_revision_skills(revision_id,skill_id,ordinal)
  values (project_revision,second_skill,0), (project_revision,first_skill,1);

  result := public.published_project_list('9002기');
  assert result->'counts' = '{"9001기":1,"9002기":2}'::jsonb;
  assert (select array_agg((card->>'id')::int order by ord)
    from jsonb_array_elements(result->'cards') with ordinality as entries(card,ord)) = array[0,9003];
  assert result#>'{cards,0,skill}' = '["Second skill","First skill"]'::jsonb;
  assert result#>>'{cards,0,legacyThumbnail}' = 'https://assets.dnd.ac/fixture.webp';
  assert not ((result#>'{cards,0}') ?| array['description','images','links','pdfId','revisionId']);
  assert public.published_project_ids() = array[0,9003,9001];
  assert public.published_project_list('09002기') =
    '{"cards":[],"counts":{"9001기":1,"9002기":2}}'::jsonb;
  assert result#>'{cards,1,skill}' = '[]'::jsonb;

  insert into public.reviews(id) values (9001),(9002),(9003),(9004);
  insert into public.review_revisions(parent_id,version,state,name,position,body,cohort_id,project_id)
  values
    (9001,1,'published','Linked','백엔드 개발자','Body',older,0),
    (9002,1,'published','Unpublished project','백엔드 개발자','Body',newer,9002),
    (9003,1,'published','Unlinked','프로덕트 디자이너','Body',null,null),
    (9004,1,'draft','Hidden','백엔드 개발자','Body',newer,0);
  select id into strict review_revision from public.review_revisions where parent_id=9001;
  insert into public.review_revision_links(revision_id,ordinal,kind,url)
  values (review_revision,0,'github','https://github.com/example'),
    (review_revision,1,'email','mailto:fixture@example.com'),
    (review_revision,2,'blog','https://example.com/');

  result := public.published_review_list('백엔드 개발자');
  assert result->'counts' = '{"백엔드 개발자":2,"프로덕트 디자이너":1}'::jsonb;
  assert (select array_agg((card->>'id')::int order by ord)
    from jsonb_array_elements(result->'cards') with ordinality as entries(card,ord)) = array[9002,9001];
  assert result#>'{cards,0,projectId}' = 'null'::jsonb;
  assert result#>'{cards,1,projectId}' = '0'::jsonb;
  assert result#>'{cards,1,links}' = '[{"kind":"github","url":"https://github.com/example"},{"kind":"blog","url":"https://example.com/"}]'::jsonb;
  assert not ((result#>'{cards,1}') ?| array['revisionId','originalProjectName']);
  assert public.published_review_list()#>'{cards,2,projectId}' = 'null'::jsonb;
  assert result#>'{cards,0,links}' = '[]'::jsonb;
  assert public.published_review_list('invalid') =
    '{"cards":[],"counts":{"백엔드 개발자":2,"프로덕트 디자이너":1}}'::jsonb;

  update public.project_revisions set state='archived' where parent_id=0;
  update public.review_revisions set state='published' where parent_id=9004;
  assert public.published_project_list('9002기')->'counts' = '{"9001기":1,"9002기":1}'::jsonb;
  assert not exists (
    select 1 from jsonb_array_elements(public.published_review_list('백엔드 개발자')->'cards') as entry(card)
    where card->'projectId' <> 'null'::jsonb
  );
  assert public.published_review_list('백엔드 개발자')->'counts' = '{"백엔드 개발자":3,"프로덕트 디자이너":1}'::jsonb;

  assert not has_function_privilege('anon','public.published_project_list(text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.published_review_list(text)','EXECUTE');
  assert not has_function_privilege('anon','public.published_project_ids()','EXECUTE');
  assert has_function_privilege('service_role','public.published_review_list(text)','EXECUTE');
end $test$;
rollback;
