create index if not exists admission_events_cohort_starts_at
  on public.admission_events (cohort_id, starts_at, id);
