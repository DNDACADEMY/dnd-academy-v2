begin;

do $$
declare
  owner_id uuid := 'cb269998-039c-4b7f-b385-138d23f9ea37';
  selected_cohort bigint;
  dates jsonb := '[{"week":1,"starts_on":"2027-01-10","ends_on":"2027-01-16"},{"week":2,"starts_on":"2027-01-18","ends_on":"2027-01-24"}]';
  reservation timestamptz := now() + interval '4 hours';
  notice public.weekly_slack_notices;
begin
  insert into auth.users (id) values (owner_id);
  insert into public.admin_accounts (user_id) values (owner_id);
  insert into public.admin_permissions (user_id, permission) values (owner_id, 'content');
  insert into public.cohorts (ordinal) values (98993) returning id into selected_cohort;
  perform public.save_cohort_week_periods(owner_id, selected_cohort, '[]', dates);
  if (select count(*) from public.cohort_week_periods where cohort_id = selected_cohort) <> 2 then
    raise exception 'activity periods were not saved';
  end if;
  begin
    perform public.save_cohort_week_periods(owner_id, selected_cohort, '[]', dates);
    raise exception 'stale save overwrote the period dates';
  exception when serialization_failure then null;
  end;
  begin
    perform public.save_cohort_week_periods(owner_id, selected_cohort, dates,
      '[{"week":1,"starts_on":"2027-01-10","ends_on":"2027-01-16"},{"week":2,"starts_on":"2027-01-16","ends_on":"2027-01-20"}]');
    raise exception 'overlapping activity periods were accepted';
  exception when invalid_parameter_value then null;
  end;

  perform public.save_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 0, 'CTEST', '첫 공지', '본문');
  select * into notice from public.claim_weekly_notice_reservation(owner_id, selected_cohort, 1::smallint, 1, 'CTEST', reservation);
  if notice.state <> 'scheduling' or notice.scheduled_at <> reservation then raise exception 'reservation not claimed'; end if;
  select * into notice from public.finish_weekly_notice_reservation(selected_cohort, 1::smallint, 2, 'scheduled', 'receipt');
  if notice.state <> 'scheduled' or notice.slack_scheduled_id <> 'receipt' then raise exception 'Slack receipt not saved'; end if;
  begin
    perform public.claim_weekly_slack_notice(owner_id, selected_cohort, 1::smallint, 2, 'CTEST');
    raise exception 'scheduled notice can be sent twice';
  exception when serialization_failure then null;
  end;

  update public.weekly_slack_notices set scheduled_at = now() + interval '2 minutes'
  where cohort_id = selected_cohort and week = 1;
  begin
    perform public.claim_weekly_notice_reservation(owner_id, selected_cohort, 1::smallint, 2, 'CTEST', null);
    raise exception 'cancellation was allowed too close to the send time';
  exception when serialization_failure then null;
  end;
  update public.weekly_slack_notices set scheduled_at = reservation
  where cohort_id = selected_cohort and week = 1;
  select * into notice from public.claim_weekly_notice_reservation(owner_id, selected_cohort, 1::smallint, 2, 'CTEST', null);
  if notice.state <> 'cancelling' or notice.slack_scheduled_id <> 'receipt' then raise exception 'cancellation not claimed'; end if;
  select * into notice from public.finish_weekly_notice_reservation(selected_cohort, 1::smallint, 3, 'draft', null);
  if notice.state <> 'draft' or notice.scheduled_at is not null or notice.slack_scheduled_id is not null then
    raise exception 'cancelled schedule did not return to draft';
  end if;
end;
$$;

rollback;
