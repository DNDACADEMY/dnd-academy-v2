alter table public.application_results
  add column if not exists waitlist_rank integer
  check (waitlist_rank is null or waitlist_rank > 0);

create table if not exists public.admission_onboarding_settings (
  cohort_id bigint primary key references public.cohorts (id),
  slack_invite_url text not null default '',
  initial_pass_subject text not null default '',
  initial_pass_body text not null default '',
  waitlist_promoted_subject text not null default '',
  waitlist_promoted_body text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.admission_onboarding_members (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id),
  application_id bigint null references public.applications (id) on delete set null,
  position public.application_position not null,
  name_ciphertext text not null,
  email_ciphertext text not null,
  name_hmac text not null,
  email_hmac text not null,
  stage text not null check (stage in ('CONFIRMED', 'WAITLIST', 'WITHDRAWN')),
  entry_source text not null check (entry_source in ('INITIAL_PASS', 'WAITLIST', 'WAITLIST_PROMOTED', 'INTERNAL')),
  waitlist_rank integer null check (waitlist_rank is null or waitlist_rank > 0),
  slack_status text not null default 'PENDING' check (slack_status in ('PENDING', 'JOINED', 'DEACTIVATE_NEEDED', 'DEACTIVATED')),
  slack_user_id text null,
  slack_manual_override boolean not null default false,
  ot_status text not null default 'PENDING' check (ot_status in ('PENDING', 'ATTENDING', 'LATE', 'ABSENT')),
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists admission_onboarding_members_cohort_application_uidx
  on public.admission_onboarding_members (cohort_id, application_id)
  where application_id is not null;

create unique index if not exists admission_onboarding_members_cohort_identity_uidx
  on public.admission_onboarding_members (cohort_id, name_hmac, email_hmac);

create index if not exists admission_onboarding_members_cohort_stage_idx
  on public.admission_onboarding_members (cohort_id, stage, position, waitlist_rank);

create table if not exists public.admission_onboarding_email_logs (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id),
  member_id bigint not null references public.admission_onboarding_members (id) on delete cascade,
  template_kind text not null check (template_kind in ('INITIAL_PASS', 'WAITLIST_PROMOTED')),
  status text not null check (status in ('SENT', 'FAILED')),
  provider_message_id text null,
  error_message text null,
  sent_by text not null,
  sent_at timestamptz not null default now()
);

create index if not exists admission_onboarding_email_logs_member_kind_status_idx
  on public.admission_onboarding_email_logs (member_id, template_kind, status, sent_at desc);

alter table public.admission_onboarding_settings enable row level security;
alter table public.admission_onboarding_members enable row level security;
alter table public.admission_onboarding_email_logs enable row level security;
