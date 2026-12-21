alter table public.cohort_week_periods
  drop constraint if exists cohort_week_periods_week_check,
  add constraint cohort_week_periods_week_check check (week >= 0 and week <= 52);

alter table public.weekly_slack_notices
  drop constraint if exists weekly_slack_notices_week_check,
  add constraint weekly_slack_notices_week_check check (week >= 0 and week <= 52);
