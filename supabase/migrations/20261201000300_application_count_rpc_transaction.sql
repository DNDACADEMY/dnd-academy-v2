-- PostgREST uses a read-only transaction for stable RPCs. These RPCs take a
-- shared row lock in require_admin to coordinate with permission revocation.
alter function public.read_application_count_snapshot(uuid, integer) volatile;
alter function public.read_application_count_history(uuid, integer, date) volatile;
