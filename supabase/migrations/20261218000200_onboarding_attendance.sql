create table if not exists public.admission_onboarding_attendance_sessions (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id),
  session_date date not null,
  title text not null,
  created_at timestamptz not null default now(),
  unique (cohort_id, session_date, title)
);

create index if not exists admission_onboarding_attendance_sessions_cohort_date_idx
  on public.admission_onboarding_attendance_sessions (cohort_id, session_date asc, id asc);

create table if not exists public.admission_onboarding_attendance_records (
  session_id bigint not null references public.admission_onboarding_attendance_sessions (id) on delete cascade,
  member_id bigint not null references public.admission_onboarding_members (id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_by text not null,
  primary key (session_id, member_id)
);

create index if not exists admission_onboarding_attendance_records_member_idx
  on public.admission_onboarding_attendance_records (member_id);

alter table public.admission_onboarding_attendance_sessions enable row level security;
alter table public.admission_onboarding_attendance_records enable row level security;
