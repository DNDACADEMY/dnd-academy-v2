\set ON_ERROR_STOP on
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  content_actor uuid := gen_random_uuid();
  source text := repeat('a', 64);
  failing_source text := repeat('b', 64);
  slot timestamptz := date_trunc('hour', statement_timestamp(), 'UTC');
  rows jsonb := '[{"row":2,"submittedAt":"2026-12-02T15:00:00+09:00","nameCiphertext":"opaque","position":"디자인"}]';
  result jsonb;
begin
  insert into auth.users(id) values (actor), (content_actor);
  insert into public.admin_accounts(user_id) values (actor), (content_actor);
  insert into public.admin_permissions(user_id,permission) values (actor,'admissions'), (content_actor,'content');

  assert public.save_organizer_application_snapshot(source, slot, rows);
  assert not public.save_organizer_application_snapshot(source, slot, '[]');
  assert not public.save_organizer_application_snapshot(source, slot, null);
  assert not public.save_organizer_application_snapshot(source, slot - interval '1 hour', '[]');

  result := public.read_organizer_application_dashboard(actor, source, 1);
  assert result->>'total' = '1';
  assert result->'positions' = '[{"count":1,"position":"디자인"}]';
  assert result#>>'{rows,0,nameCiphertext}' = 'opaque';
  assert (result->>'successfulSlot')::timestamptz = slot;
  assert public.read_organizer_application_dashboard(actor, source, 2)->'rows' = '[]'::jsonb;

  update public.organizer_application_sync set visible_after = '2026-12-02T15:00:00+09:00'
  where source_key = source;
  insert into public.organizer_application_snapshot (source_key, source_row, submitted_at, position)
    values (source, 3, '2026-12-02T15:00:01+09:00', '개발');
  result := public.read_organizer_application_dashboard(actor, source, 1);
  assert result->>'total' = '1';
  assert result->'positions' = '[{"count":1,"position":"개발"}]';
  assert result#>>'{rows,0,row}' = '3';
  assert (select count(*) from public.organizer_application_snapshot where source_key = source) = 2;
  update public.organizer_application_sync set visible_after = '2026-12-02T15:00:01+09:00'
  where source_key = source;
  result := public.read_organizer_application_dashboard(actor, source, 1);
  assert result->>'total' = '0' and result->'positions' = '[]'::jsonb and result->'rows' = '[]'::jsonb;

  insert into public.organizer_application_sync(source_key, attempted_slot, successful_slot, synced_at)
    values (failing_source, slot - interval '1 hour', slot - interval '1 hour', slot - interval '1 hour');
  insert into public.organizer_application_snapshot(source_key, source_row, submitted_at)
    values (failing_source, 2, slot - interval '1 hour');
  assert public.save_organizer_application_snapshot(failing_source, slot, null);
  result := public.read_organizer_application_dashboard(actor, failing_source, 1);
  assert result->>'total' = '1';
  assert (result->>'successfulSlot')::timestamptz = slot - interval '1 hour';
  assert (result->>'attemptedSlot')::timestamptz = slot;
  assert public.save_organizer_application_snapshot(failing_source, slot, '[]');
  result := public.read_organizer_application_dashboard(actor, failing_source, 1);
  assert result->>'total' = '0';
  assert (result->>'successfulSlot')::timestamptz = slot;

  begin
    perform public.read_organizer_application_dashboard(content_actor, source, 1);
    raise exception 'content permission unexpectedly read organizer applications';
  exception when insufficient_privilege then null;
  end;
  delete from public.admin_permissions where user_id = actor;
  begin
    perform public.read_organizer_application_dashboard(actor, source, 1);
    raise exception 'revoked admissions permission unexpectedly read organizer applications';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('authenticated','public.read_organizer_application_dashboard(uuid,text,integer)','execute');
end $test$;
rollback;
