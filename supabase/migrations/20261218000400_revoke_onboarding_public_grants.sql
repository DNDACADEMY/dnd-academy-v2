revoke all on table
  public.admission_onboarding_settings,
  public.admission_onboarding_members,
  public.admission_onboarding_email_logs,
  public.admission_onboarding_attendance_sessions,
  public.admission_onboarding_attendance_records
from anon, authenticated;

revoke all on sequence
  public.admission_onboarding_members_id_seq,
  public.admission_onboarding_email_logs_id_seq,
  public.admission_onboarding_attendance_sessions_id_seq
from anon, authenticated;
