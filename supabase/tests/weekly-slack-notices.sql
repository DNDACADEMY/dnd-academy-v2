begin;

do $$
declare
  owner_id uuid := 'a948dd6d-0938-40f4-aca7-0db2848bb3b2';
  other_id uuid := 'a948dd6d-0938-40f4-aca7-0db2848bb3b3';
  selected_cohort bigint;
  notice public.weekly_slack_notices;
begin
  insert into auth.users (id) values (owner_id), (other_id);
  insert into public.admin_accounts (user_id) values (owner_id), (other_id);
  insert into public.admin_permissions (user_id, permission) values (owner_id, 'content'), (other_id, 'admissions');
  insert into public.cohorts (ordinal) values (98994) returning id into selected_cohort;

  begin
    perform public.save_weekly_slack_notice(other_id, selected_cohort, 1::smallint, 0, 'CTEST', '제목', '본문');
    raise exception 'admissions actor saved a notice';
  exception when insufficient_privilege then null;
  end;

  select * into notice from public.save_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 0, 'CTEST', '제목', '본문');
  if notice.state <> 'draft' or notice.revision <> 1 then raise exception 'draft not saved'; end if;
  begin
    perform public.save_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 0, 'CTEST', '다른 제목', '다른 본문');
    raise exception 'same week created twice';
  exception when serialization_failure then null;
  end;

  begin
    perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 1, 'CWRONG');
    raise exception 'a different channel was claimed';
  exception when serialization_failure then null;
  end;

  select * into notice from public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 1, 'CTEST');
  if notice.state <> 'sending' or notice.revision <> 2 then raise exception 'notice not claimed'; end if;
  begin
    perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 1, 'CTEST');
    raise exception 'notice was claimed twice';
  exception when serialization_failure then null;
  end;

  perform public.finish_weekly_slack_notice(selected_cohort, 1::smallint, 2, 'failed', null);
  select * into notice from public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 2, 'CTEST');
  if notice.revision <> 3 then raise exception 'known failure cannot be retried'; end if;

  select * into notice from public.finish_weekly_slack_notice(selected_cohort, 1::smallint, 3, 'sent', '1000.2000');
  if notice.state <> 'sent' or notice.slack_ts <> '1000.2000' or notice.sent_at is null then
    raise exception 'receipt not saved';
  end if;
  begin
    perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 3, 'CTEST');
    raise exception 'sent notice was claimed again';
  exception when serialization_failure then null;
  end;

  perform public.save_weekly_slack_notice(owner_id, selected_cohort, 2::smallint, 0, 'CTEST', '제목', '본문');
  perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 2::smallint, 1, 'CTEST');
  perform public.finish_weekly_slack_notice(selected_cohort, 2::smallint, 2, 'unknown', null);
  begin
    perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 2::smallint, 2, 'CTEST');
    raise exception 'uncertain delivery was re-sent';
  exception when serialization_failure then null;
  end;
end;
$$;

rollback;
