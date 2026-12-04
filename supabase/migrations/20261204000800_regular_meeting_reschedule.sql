begin;

alter table public.regular_meeting_settings
  add column reminder_channel_id text check (reminder_channel_id ~ '^[CG][A-Z0-9]{2,49}$');
alter table public.regular_meetings
  add column reminder_channel_id text check (reminder_channel_id ~ '^[CG][A-Z0-9]{2,49}$'),
  add column meeting_time time not null default time '21:00'
    check (meeting_time > time '09:00' and meeting_time < time '24:00');

create function public.save_regular_meeting_settings(
  actor uuid, active boolean, member_id text, destination text, selected_date date, reminder_destination text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.save_regular_meeting_settings(actor, active, member_id, destination, selected_date);
  update public.regular_meeting_settings set reminder_channel_id = reminder_destination where singleton;
end $$;

create function public.reschedule_regular_meeting(
  day date, member_id text, new_day date, new_time time, at_time timestamptz
) returns text language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  meeting public.regular_meetings%rowtype;
  request_day date;
begin
  select * into meeting from public.regular_meetings
  where meeting_date = day and approver_id = member_id for update;
  if not found or meeting.state not in ('requesting', 'awaiting') then return 'unavailable'; end if;
  request_day := coalesce(meeting.confirmation_date, meeting.meeting_date - 1);

  if local_time < request_day + time '09:00' or local_time >= (request_day + 1)::timestamp then
    return 'expired';
  end if;
  if new_day is null or new_day not between request_day + 1 and request_day + 7 then return 'invalid_date'; end if;
  if new_time is null or new_time <= time '09:00' or new_time >= time '24:00' then return 'invalid_time'; end if;

  update public.regular_meetings
  set meeting_date = new_day, meeting_time = new_time, confirmation_date = request_day, state = 'approved'
  where meeting_date = day;
  return 'approved';
exception when unique_violation then return 'conflict';
end $$;

create or replace function public.read_regular_meetings(actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'singleton' from public.regular_meeting_settings s),
    'meetings', coalesce((select jsonb_agg(to_jsonb(m) order by m.meeting_date desc) from (
      select meeting_date, meeting_time, state, notion_url, slack_ts, channel_id, reminder_state
      from public.regular_meetings order by meeting_date desc limit 8
    ) m), '[]'::jsonb)
  );
end $$;

create or replace function public.claim_regular_meeting(at_time timestamptz default statement_timestamp(), selected_day date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  local_day date := local_time::date;
  local_hour time := local_time::time;
  meeting public.regular_meetings%rowtype;
  settings public.regular_meeting_settings%rowtype;
begin
  -- Hold the same lock as the settings writer until the job is claimed.
  select * into settings from public.regular_meeting_settings where singleton for update;
  update public.regular_meetings set state = 'needs_review'
  where state in ('requesting', 'publishing') and started_at <= at_time - interval '2 minutes';

  update public.regular_meetings set state = 'expired'
  where state in ('queued', 'awaiting') and coalesce(confirmation_date, meeting_date - 1) < local_day;

  update public.regular_meetings set state = 'needs_review'
  where state = 'approved' and meeting_date + meeting_time <= local_time;

  if not coalesce(settings.enabled, false) then return null; end if;
  if selected_day is null and extract(isodow from local_day) = 2 and local_hour >= time '09:00' then
    if not exists (
      select 1 from public.regular_meetings where coalesce(confirmation_date, meeting_date - 1) = local_day
    ) then
      insert into public.regular_meetings(meeting_date, confirmation_date, approver_id, channel_id, reminder_channel_id)
      values (
        case when settings.next_meeting_date between local_day + 1 and local_day + 7
          then settings.next_meeting_date else local_day + 1 end,
        local_day, settings.approver_id, settings.channel_id, settings.reminder_channel_id
      ) on conflict do nothing;
    end if;
    if settings.next_meeting_date <= local_day + 7 then
      update public.regular_meeting_settings set next_meeting_date = null where singleton;
    end if;
  end if;

  select * into meeting from public.regular_meetings
  where (selected_day is null and state = 'queued' and extract(isodow from local_day) = 2
      and coalesce(confirmation_date, meeting_date - 1) = local_day and local_hour >= time '09:00')
     or (state = 'approved' and (selected_day is null or meeting_date = selected_day)
      and meeting_date + meeting_time > local_time)
  order by meeting_date for update skip locked limit 1;
  if not found then return null; end if;

  update public.regular_meetings m
  set state = case meeting.state when 'queued' then 'requesting' else 'publishing' end, started_at = at_time
  where m.meeting_date = meeting.meeting_date returning m.* into meeting;
  return to_jsonb(meeting);
end $$;

create or replace function public.claim_regular_meeting_reminder(at_time timestamptz default statement_timestamp())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  meeting public.regular_meetings%rowtype;
  enabled boolean;
begin
  update public.regular_meetings set reminder_state = 'needs_review'
  where reminder_state = 'sending' and reminder_started_at <= at_time - interval '2 minutes';

  if local_time::time < time '09:00' then return null; end if;
  select s.enabled into enabled from public.regular_meeting_settings s where singleton for share;
  if not coalesce(enabled, false) then return null; end if;

  select * into meeting from public.regular_meetings
  where meeting_date = local_time::date and confirmation_date is not null
    and state = 'sent' and reminder_state is null and local_time::time < meeting_time
  for update skip locked;
  if not found then return null; end if;

  update public.regular_meetings set reminder_state = 'sending', reminder_started_at = at_time
  where meeting_date = meeting.meeting_date returning * into meeting;
  return jsonb_build_object('meeting_date', meeting.meeting_date, 'channel_id', coalesce(meeting.reminder_channel_id, meeting.channel_id), 'meeting_time', meeting.meeting_time,
    'notion_url', meeting.notion_url);
end $$;

revoke execute on function public.save_regular_meeting_settings(uuid,boolean,text,text,date,text),
  public.reschedule_regular_meeting(date,text,date,time,timestamptz) from public, anon, authenticated;
grant execute on function public.save_regular_meeting_settings(uuid,boolean,text,text,date,text),
  public.reschedule_regular_meeting(date,text,date,time,timestamptz) to service_role;

commit;
