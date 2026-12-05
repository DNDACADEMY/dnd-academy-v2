\set ON_ERROR_STOP on
begin;

do $$
declare
  editor uuid := gen_random_uuid();
  other_admin uuid := gen_random_uuid();
  cursor_at timestamptz;
  cursor_id uuid;
  result jsonb;
  ids uuid[] := '{}';
  expected uuid[];
  old_history jsonb;
  late_link uuid := gen_random_uuid();
  page_number integer := 0;
begin
  insert into auth.users(id) values (editor), (other_admin);
  insert into public.admin_accounts(user_id) values (editor), (other_admin);
  insert into public.admin_permissions values (editor, 'content'), (other_admin, 'admissions');
  insert into public.cohorts(ordinal) values (9988);
  assert not has_function_privilege('anon',
    'public.admin_organizer_submission_history(uuid,integer,text,text,timestamptz,uuid)', 'execute');
  assert not has_table_privilege('authenticated', 'public.submission_link_rows', 'select');
  begin
    perform public.admin_organizer_submission_history(other_admin, 9988);
    raise exception 'admissions-only account accessed organizer links';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_organizer_submission_history(editor, 9988, before_at => statement_timestamp());
    raise exception 'an incomplete cursor was accepted';
  exception when invalid_parameter_value then null;
  end;

  -- All rows share one microsecond timestamp so every page depends on the UUID tiebreaker.
  with links as (
    insert into public.content_submission_links
      (id, token_hash, issued_by, kind, organizer_position, organizer_archived, label, created_at, expires_at, revoked_at)
    select md5('cursor-id-' || n)::uuid, lpad(to_hex(n), 64, '0'), editor, 'organizer', '개발', false,
      case when n <= 105 then '가 Team %_ ' else '가 Team AB ' end || n,
      '2026-11-01 10:00:00.123456+00', statement_timestamp() + interval '1 day',
      case when n = 105 then statement_timestamp() end
    from generate_series(1, 109) as n returning id
  )
  insert into public.content_submission_drafts(link_id) select id from links;
  update public.content_submission_drafts set version = 1 where link_id = md5('cursor-id-104')::uuid;

  select array_agg(id order by id desc) into expected
  from public.content_submission_links
  where issued_by = editor and label like '가 Team %' and strpos(label, '%_') > 0
    and revoked_at is null and id <> md5('cursor-id-104')::uuid;

  loop
    page_number := page_number + 1;
    assert page_number <= 3, 'cursor did not terminate';
    result := public.admin_organizer_submission_history(
      editor, 9988, U&'\1100\1161 TEAM %_', 'issued', cursor_at, cursor_id);
    assert result->>'waitingCount' = '0';
    assert jsonb_array_length(result->'links') = case when page_number < 3 then 50 else 3 end;
    assert not exists (select 1 from jsonb_array_elements(result->'links') row
      where row <> public.submission_link_data((row->>'id')::uuid));
    ids := ids || array(select (row->>'id')::uuid from jsonb_array_elements(result->'links') row);

    if page_number = 1 then
      -- A new row ahead of the cursor must not shift or duplicate the remaining pages.
      insert into public.content_submission_links
        (id, token_hash, issued_by, kind, organizer_position, organizer_archived, label, created_at, expires_at)
      values (late_link, repeat('f', 64), editor, 'organizer', '개발', false, '가 Team %_ 새 링크',
        '2026-11-02 00:00:00+00', statement_timestamp() + interval '1 day');
      insert into public.content_submission_drafts(link_id) values (late_link);
    end if;
    exit when result->'nextCursor' = 'null'::jsonb;
    cursor_at := (result->'nextCursor'->>'at')::timestamptz;
    cursor_id := (result->'nextCursor'->>'id')::uuid;
    assert cursor_at = '2026-11-01 10:00:00.123456+00' and cursor_id = ids[cardinality(ids)];
  end loop;
  assert ids = expected, 'filtered history had missing, duplicate, or misordered links';
  assert jsonb_array_length(public.admin_organizer_submission_history(editor, 9988, '%_', 'editing')->'links') = 1;
  assert jsonb_array_length(public.admin_organizer_submission_history(editor, 9988, '%_', 'revoked')->'links') = 1;

  old_history := public.admin_submission_view(editor, 'organizers', 9988);
  assert public.admin_organizer_submission_history(editor, 9988)->'links'->0 = old_history->'links'->0;
  assert public.admin_organizer_submission_history(editor, 9988, '검색 결과 없음')->'links' = '[]'::jsonb;
end
$$;

rollback;
