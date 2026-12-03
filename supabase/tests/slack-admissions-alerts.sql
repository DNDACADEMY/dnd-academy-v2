\set ON_ERROR_STOP on
begin;
set local timezone = 'UTC';

do $test$
declare
  allowed uuid := gen_random_uuid();
  denied uuid := gen_random_uuid();
  target_cohort bigint;
  captured_at timestamptz := '2030-01-02 04:00:00+09';
  token uuid;
  delivery_id bigint;
  retry_job text;
  due_at timestamptz;
  queued_requests integer;
  initial_revision bigint;
  next_delivery_id bigint;
  delivery jsonb;
begin
  insert into auth.users(id) values (allowed), (denied);
  insert into public.admin_accounts(user_id) values (allowed), (denied);
  insert into public.admin_permissions(user_id, permission) values (allowed, 'admissions'), (denied, 'content');
  insert into public.cohorts(ordinal) values (9935) returning id into target_cohort;
  delete from public.recruitment_controls;
  insert into public.recruitment_controls(singleton, cohort_id, application_mode, starts_at, ends_at, designer_url, developer_url, notification_url, passboard_mode)
  values (true, target_cohort, 'auto', '2030-01-01 00:00:00+09', '2030-01-03 00:00:00+09',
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
  perform vault.create_secret('https://example.test/slack-worker', 'dnd_slack_admissions_url');
  perform vault.create_secret('fixture-worker-secret', 'dnd_slack_admissions_worker_secret');
  perform public.save_slack_admissions_setting(allowed, 'summary', 'GTEST456', true, '00:05');
  assert (select schedule from cron.job where jobname = 'dnd-slack-admissions-alerts') = '5 15 * * *';
  perform public.save_slack_admissions_setting(allowed, 'summary', 'GTEST456', true, '18:10');
  assert (select schedule from cron.job where jobname = 'dnd-slack-admissions-alerts') = '10 9 * * *';
  assert (select count(*) from cron.job where jobname = 'dnd-slack-admissions-alerts') = 1;
  insert into public.admission_application_count_snapshots(
    cohort_id, hour_at, designer_count, designer_read_at, developer_read_at, backend_count, unclassified_count)
  values (target_cohort, '2030-01-01 23:00:00+09', 4, captured_at, captured_at, 7, 0);
  perform public.plan_slack_admissions_alerts('2030-01-02 18:09:00+09');
  assert not exists (select 1 from public.slack_admissions_deliveries where event = 'summary');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:10:00+09');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:15:00+09');
  assert (select count(*) from public.slack_admissions_deliveries where event = 'summary') = 1;
  select id into delivery_id from public.slack_admissions_deliveries where event = 'summary';
  delivery := public.claim_slack_admissions_delivery(delivery_id);
  assert public.claim_slack_admissions_delivery(delivery_id) is null;
  assert delivery->>'kind' = 'summary' and delivery->>'channelId' = 'GTEST456';
  assert (delivery->>'eventAt')::timestamptz = '2030-01-02 00:00:00+09';
  assert delivery#>>'{baseline,designer_count}' = '4' and delivery#>>'{snapshot,designer_count}' = '7';
  token := (delivery->>'attemptId')::uuid;
  perform public.finish_slack_admissions_alert((delivery->>'id')::bigint, gen_random_uuid(), 'sent', '0.1', null);
  assert (select state from public.slack_admissions_deliveries where id = (delivery->>'id')::bigint) = 'sending';
  retry_job := 'dnd-slack-admissions-retry-' || delivery_id;
  assert not exists (select 1 from cron.job where jobname = retry_job);
  begin
    perform public.finish_slack_admissions_alert(delivery_id, token, 'pending', null, 'network_error', 90);
    raise exception 'unexpected retry for a network error';
  exception when invalid_parameter_value then null;
  end;
  perform public.finish_slack_admissions_alert(delivery_id, token, 'pending', null, 'rate_limited', 90);
  assert exists (select 1 from cron.job where jobname = retry_job);
  assert public.claim_slack_admissions_delivery(delivery_id) is null;
  -- Advance the fixture's retry time and invoke the same callback used by pg_cron.
  due_at := date_trunc('minute', statement_timestamp());
  perform cron.schedule(retry_job, '0 0 1 1 *',
    format('select public.run_slack_admissions_retry(%s, %L::timestamptz)', delivery_id, due_at));
  update public.slack_admissions_deliveries set available_at = due_at where id = delivery_id;
  select count(*) into queued_requests from net.http_request_queue;
  perform public.run_slack_admissions_retry(delivery_id, due_at);
  perform public.run_slack_admissions_retry(delivery_id, due_at);
  assert (select count(*) from net.http_request_queue) = queued_requests + 1;
  assert not exists (select 1 from cron.job where jobname = retry_job);
  update public.slack_admissions_deliveries set available_at = statement_timestamp()
  where id = (delivery->>'id')::bigint;
  delivery := public.claim_slack_admissions_delivery(delivery_id);
  assert delivery->>'kind' = 'summary';
  update public.slack_admissions_deliveries set available_at = statement_timestamp()
  where id = (delivery->>'id')::bigint;
  assert public.claim_slack_admissions_delivery(delivery_id) is null;
  assert (select state from public.slack_admissions_deliveries where id = (delivery->>'id')::bigint) = 'unknown';
  -- Keep the original sent record. Only a changed send time can create
  -- another delivery for the same cohort and KST date.
  update public.slack_admissions_deliveries set state = 'sent', slack_ts = '1.1'
  where id = delivery_id returning schedule_revision into initial_revision;
  perform public.save_slack_admissions_setting(allowed, 'summary', 'CTEST123', true, '18:10');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:11:00+09');
  assert (select count(*) from public.slack_admissions_deliveries where event = 'summary') = 1;
  assert (select schedule_revision from public.slack_admissions_settings where rule = 'summary') = initial_revision;

  perform public.save_slack_admissions_setting(allowed, 'summary', 'CTEST123', true, '18:40');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:39:00+09');
  assert (select count(*) from public.slack_admissions_deliveries where event = 'summary') = 1;
  perform public.plan_slack_admissions_alerts('2030-01-02 18:40:00+09');
  perform public.save_slack_admissions_setting(allowed, 'summary', 'CTEST123', true, '18:40');
  perform public.plan_slack_admissions_alerts('2030-01-02 18:41:00+09');
  assert (select count(*) from public.slack_admissions_deliveries where event = 'summary') = 2;
  select id into strict next_delivery_id from public.slack_admissions_deliveries
  where cohort_id = target_cohort and event = 'summary' and schedule_revision = initial_revision + 1;
  assert public.claim_slack_admissions_delivery(delivery_id) is null;
  delivery := public.claim_slack_admissions_delivery(next_delivery_id);
  assert delivery->>'channelId' = 'CTEST123';
  assert public.claim_slack_admissions_delivery(next_delivery_id) is null;
  perform public.finish_slack_admissions_alert(next_delivery_id, (delivery->>'attemptId')::uuid,
    'pending', null, 'rate_limited', 90);
  assert exists (select 1 from cron.job where jobname = 'dnd-slack-admissions-retry-' || next_delivery_id);
  perform public.save_slack_admissions_setting(allowed, 'summary', 'CTEST123', true, '19:10');
  assert (select state from public.slack_admissions_deliveries where id = next_delivery_id) = 'cancelled';
  assert not exists (select 1 from cron.job where jobname = 'dnd-slack-admissions-retry-' || next_delivery_id);
  assert (select slack_ts from public.slack_admissions_deliveries where id = delivery_id) = '1.1';

  perform public.save_slack_admissions_setting(allowed, 'summary', 'GTEST456', false, '18:10');
  assert not exists (select 1 from cron.job where jobname in ('dnd-slack-admissions-alerts', retry_job));
  assert not has_function_privilege('authenticated', 'public.claim_slack_admissions_delivery(bigint)', 'execute');
  assert not has_function_privilege('service_role', 'public.slack_admissions_worker_config()', 'execute');
end
$test$;

rollback;
