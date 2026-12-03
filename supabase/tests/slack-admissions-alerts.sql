\set ON_ERROR_STOP on
begin;

do $test$
declare
  allowed uuid := gen_random_uuid();
  denied uuid := gen_random_uuid();
  target_cohort bigint;
  captured_at timestamptz := '2030-01-02 04:00:00+09';
  token uuid;
  delivery jsonb;
begin
  insert into auth.users(id) values (allowed), (denied);
  insert into public.admin_accounts(user_id) values (allowed), (denied);
  insert into public.admin_permissions(user_id, permission) values (allowed, 'admissions'), (denied, 'content');
  insert into public.cohorts(ordinal) values (9935) returning id into target_cohort;
  delete from public.recruitment_controls;
  insert into public.recruitment_controls(cohort_id, application_mode, starts_at, ends_at, designer_url, developer_url, notification_url, passboard_mode)
  values (target_cohort, 'auto', '2030-01-01 00:00:00+09', '2030-01-03 00:00:00+09',
    'https://example.test/design', 'https://example.test/develop', 'https://example.test/notify', 'auto');

  begin
    perform public.save_slack_admissions_setting(denied, 'summary', 'CTEST123', true, '18:10');
    raise exception 'content-only account saved Slack settings';
  exception when insufficient_privilege then null;
  end;

  assert public.reserve_slack_admissions_test(allowed, 'CTEST123');
  assert not public.reserve_slack_admissions_test(allowed, 'CTEST123');
  -- Older deployments may have enabled health and queued alerts. The planner only
  -- schedules summaries and neither old alert can be claimed for delivery.
  insert into public.slack_admissions_settings (rule, channel_id, enabled)
  values ('health', 'CTEST123', true)
  on conflict (rule) do update set enabled = true;
  perform public.plan_slack_admissions_alerts('2030-01-02 03:15:00+09');
  assert not exists (select 1 from public.slack_admissions_deliveries where cohort_id = target_cohort);
  insert into public.slack_admissions_deliveries(cohort_id, event, event_at)
  values (target_cohort, 'delayed', captured_at), (target_cohort, 'recovered', captured_at);
  assert public.claim_slack_admissions_alert() is null;

  insert into public.admission_application_count_snapshots(
    cohort_id, hour_at, designer_count, designer_read_at, developer_read_at, backend_count, unclassified_count)
  values (target_cohort, captured_at, 7, captured_at, captured_at, 9, 0);
  perform public.save_slack_admissions_setting(allowed, 'summary', 'GTEST456', true, '18:10');
  insert into public.admission_application_count_snapshots(
    cohort_id, hour_at, designer_count, designer_read_at, developer_read_at, backend_count, unclassified_count)
  values (target_cohort, '2030-01-01 23:00:00+09', 4, captured_at, captured_at, 7, 0);
  perform public.plan_slack_admissions_alerts('2030-01-02 18:09:00+09');
  assert not exists (select 1 from public.slack_admissions_deliveries where event = 'summary');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:10:00+09');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:15:00+09');
  assert (select count(*) from public.slack_admissions_deliveries where event = 'summary') = 1;
  delivery := public.claim_slack_admissions_alert();
  assert delivery->>'kind' = 'summary' and delivery->>'channelId' = 'GTEST456';
  assert (delivery->>'eventAt')::timestamptz = '2030-01-02 00:00:00+09';
  assert delivery#>>'{baseline,designer_count}' = '4' and delivery#>>'{snapshot,designer_count}' = '7';
  token := (delivery->>'attemptId')::uuid;
  perform public.finish_slack_admissions_alert((delivery->>'id')::bigint, gen_random_uuid(), 'sent', '0.1', null);
  assert (select state from public.slack_admissions_deliveries where id = (delivery->>'id')::bigint) = 'sending';
  perform public.finish_slack_admissions_alert((delivery->>'id')::bigint, token, 'pending', null, 'rate_limited', 90);
  assert public.claim_slack_admissions_alert() is null;
  update public.slack_admissions_deliveries set available_at = statement_timestamp()
  where id = (delivery->>'id')::bigint;
  delivery := public.claim_slack_admissions_alert();
  assert delivery->>'kind' = 'summary';
  update public.slack_admissions_deliveries set available_at = statement_timestamp()
  where id = (delivery->>'id')::bigint;
  assert public.claim_slack_admissions_alert() is null;
  assert (select state from public.slack_admissions_deliveries where id = (delivery->>'id')::bigint) = 'unknown';
  assert not has_function_privilege('authenticated', 'public.claim_slack_admissions_alert()', 'execute');
end
$test$;

rollback;
