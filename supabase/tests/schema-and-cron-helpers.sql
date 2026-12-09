begin;

do $$
declare
  retained_count int;
  unexpected_fns text;
  rev_before int;
  rev_after int;
  organizer_id int;
  deleted_rejected boolean := false;
begin
  -- Verify only the 10 retained trigger and pg_cron helper functions remain in public.
  select count(*), string_agg(p.proname, ', ' order by p.proname)
  into retained_count, unexpected_fns
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname not in (
      'bump_regular_meeting_settings_revision',
      'require_undeleted_organizer_revision',
      'application_count_snapshot_target',
      'due_slack_notice_receipt_targets',
      'sync_slack_admissions_schedule',
      'run_slack_admissions_daily',
      'run_slack_admissions_retry',
      'plan_slack_admissions_alerts',
      'dispatch_slack_admissions_delivery',
      'slack_admissions_worker_config'
    );
  if retained_count <> 0 then
    raise exception 'Unexpected public functions remain: %', unexpected_fns;
  end if;

  select count(*)
  into retained_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public';
  if retained_count <> 10 then
    raise exception 'Expected exactly 10 retained public functions, found %', retained_count;
  end if;

  -- Verify admission_events cohort index exists.
  if to_regclass('public.admission_events_cohort_starts_at') is null then
    raise exception 'Missing index public.admission_events_cohort_starts_at';
  end if;

  -- Verify bump_regular_meeting_settings_revision trigger increments revision on change.
  insert into public.regular_meeting_settings (singleton, enabled, channel_id, approver_id)
  values (true, false, 'CTEST001', 'UTEST001')
  on conflict (singleton) do update set enabled = excluded.enabled;

  select revision into rev_before from public.regular_meeting_settings where singleton;
  update public.regular_meeting_settings set channel_id = 'CTEST002' where singleton;
  select revision into rev_after from public.regular_meeting_settings where singleton;
  if rev_after <> rev_before + 1 then
    raise exception 'Expected regular_meeting_settings revision to increment from % to %, got %', rev_before, rev_before + 1, rev_after;
  end if;

  -- Verify require_undeleted_organizer_revision trigger blocks revisions for soft-deleted organizers.
  insert into public.organizers (deleted_at) values (now()) returning id into organizer_id;
  begin
    insert into public.organizer_revisions (
      parent_id, version, edit_number, state, name, author, position, introduction, is_archived
    ) values (
      organizer_id, 1, 1, 'draft', '삭제된 운영진', 'author', '개발', 'intro', false
    );
  exception when serialization_failure then
    deleted_rejected := true;
  end;
  if not deleted_rejected then
    raise exception 'Expected trigger to reject revision insert for soft-deleted organizer';
  end if;

  -- Verify pg_cron helper functions are callable.
  perform public.application_count_snapshot_target(date_trunc('hour', now(), 'UTC'));
  perform * from public.due_slack_notice_receipt_targets(1);
end $$;

rollback;
