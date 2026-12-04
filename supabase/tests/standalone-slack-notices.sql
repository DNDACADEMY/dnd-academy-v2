begin;
do $$
declare
  actor uuid := 'cd269998-039c-4b7f-b385-138d23f9ea37';
  notice_id uuid := gen_random_uuid();
  another_id uuid := gen_random_uuid();
  cohort bigint;
  other_cohort bigint;
  notice public.standalone_slack_notices;
  receipt_ref uuid;
  receipt_ts text := (extract(epoch from now() - interval '10 seconds'))::numeric(20,6)::text;
begin
  insert into auth.users (id) values (actor);
  insert into public.admin_accounts (user_id) values (actor);
  insert into public.cohorts (ordinal) values (98765) returning id into cohort;
  insert into public.cohorts (ordinal) values (98766) returning id into other_cohort;

  begin
    perform public.save_standalone_slack_notice(actor, cohort, notice_id, 0, 'CTEST', 'OT 안내', '본문');
    raise exception 'unauthorized admin saved a notice';
  exception when insufficient_privilege then null;
  end;
  insert into public.admin_permissions (user_id, permission) values (actor, 'content');
  perform public.save_standalone_slack_notice(actor, cohort, notice_id, 0, 'CTEST', 'OT 안내', '본문');
  perform public.save_standalone_slack_notice(actor, cohort, another_id, 0, 'CTEST', '일정 변경', '본문');
  assert (select count(*) from public.standalone_slack_notices where cohort_id = cohort) = 2;
  assert not exists (select 1 from public.weekly_slack_notices where cohort_id = cohort);

  begin
    perform public.claim_standalone_slack_notice(actor, other_cohort, notice_id, 1, 'CTEST', 'send', null);
    raise exception 'notice could be sent by selecting another cohort';
  exception when serialization_failure then null;
  end;

  notice := public.claim_standalone_slack_notice(actor, cohort, notice_id, 1, 'CTEST', 'schedule', now() + interval '1 hour');
  assert notice.state = 'scheduling' and notice.delivery_ref is not null;
  receipt_ref := notice.delivery_ref;
  notice := public.finish_standalone_slack_notice(cohort, notice_id, 2, 'scheduled', 'reservation');
  assert notice.state = 'scheduled' and notice.slack_ts is null;

  begin
    perform public.claim_standalone_slack_notice(actor, cohort, notice_id, 1, 'CTEST', 'send', null);
    raise exception 'stale revision could send a duplicate';
  exception when serialization_failure then null;
  end;

  notice := public.claim_standalone_notice_receipt_check(cohort, notice_id);
  assert notice.id is null, 'a future reservation should not check Slack';
  update public.standalone_slack_notices set scheduled_at = now() - interval '1 minute' where id = notice_id;
  notice := public.claim_standalone_notice_receipt_check(cohort, notice_id);
  assert notice.id = notice_id and notice.delivery_ref = receipt_ref;
  notice := public.claim_standalone_notice_receipt_check(cohort, notice_id);
  assert notice.id is null, 'duplicate receipt checks must be throttled';
  notice := public.record_standalone_notice_receipt(cohort, notice_id, 3, gen_random_uuid(), receipt_ts);
  assert notice.id is null, 'an unrelated receipt cannot mark the notice as sent';
  notice := public.record_standalone_notice_receipt(cohort, notice_id, 3, receipt_ref, receipt_ts);
  assert notice.state = 'sent' and notice.slack_ts = receipt_ts and notice.revision = 4;
  assert not has_function_privilege('anon', 'public.claim_standalone_notice_receipt_check(bigint,uuid)', 'execute');
  assert not has_table_privilege('authenticated', 'public.standalone_slack_notices', 'select');
end
$$;
rollback;
