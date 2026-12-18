alter table public.admission_onboarding_settings
  add column if not exists waitlist_notice_subject text not null default '',
  add column if not exists waitlist_notice_body text not null default '';

alter table public.admission_onboarding_email_logs
  drop constraint if exists admission_onboarding_email_logs_template_kind_check;

alter table public.admission_onboarding_email_logs
  add constraint admission_onboarding_email_logs_template_kind_check
  check (template_kind in ('INITIAL_PASS', 'WAITLIST_NOTICE', 'WAITLIST_PROMOTED'));
