begin;

alter table public.regular_meeting_settings
  add column revision integer not null default 1 check (revision > 0);

create function public.bump_regular_meeting_settings_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision;
  if new is distinct from old then
    new.revision := old.revision + 1;
  end if;
  return new;
end $$;

create trigger regular_meeting_settings_revision
before update on public.regular_meeting_settings
for each row execute function public.bump_regular_meeting_settings_revision();

create function public.save_regular_meeting_settings_if_current(
  actor uuid, expected_revision integer, active boolean, member_id text, destination text,
  selected_date date, reminder_destination text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_revision integer;
  saved jsonb;
begin
  perform public.require_admin(actor, 'content');
  -- Also serialize the first save, before a singleton row exists.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dnd.regular_meeting_settings', 0));
  select revision into current_revision from public.regular_meeting_settings where singleton for update;

  if coalesce(current_revision, 0) is distinct from expected_revision then
    return null;
  end if;

  perform public.save_regular_meeting_settings(actor, active, member_id, destination, selected_date, reminder_destination);
  select to_jsonb(s) - 'singleton' into saved from public.regular_meeting_settings s where singleton;
  return saved;
end $$;

revoke execute on function public.save_regular_meeting_settings_if_current(uuid,integer,boolean,text,text,date,text)
  from public, anon, authenticated;
grant execute on function public.save_regular_meeting_settings_if_current(uuid,integer,boolean,text,text,date,text)
  to service_role;

commit;
