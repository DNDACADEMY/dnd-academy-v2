begin;

alter table public.regular_meeting_settings add column next_meeting_date date;
alter table public.regular_meetings
  drop constraint regular_meetings_meeting_date_check,
  add column confirmation_date date unique,
  add column reminder_state text check (reminder_state in ('sending', 'sent', 'needs_review')),
  add column reminder_started_at timestamptz,
  add column reminder_slack_ts text,
  add constraint regular_meetings_confirmation_date_check check (
    extract(isodow from confirmation_date) = 2
    and meeting_date between confirmation_date + 1 and confirmation_date + 7
  );

-- The four-argument RPC remains available to deployments that predate the date picker.
create function public.save_regular_meeting_settings(
  actor uuid, active boolean, member_id text, destination text, selected_date date
) returns void language plpgsql security definer set search_path = '' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  request_day date;
begin
  perform public.save_regular_meeting_settings(actor, active, member_id, destination);
  if selected_date is not null then
    if not isfinite(selected_date) or selected_date <= today then raise invalid_parameter_value; end if;
    -- The request is on the Tuesday strictly before the meeting, including Tuesday meetings.
    request_day := selected_date - ((extract(isodow from selected_date)::int + 4) % 7 + 1);
    if request_day < today or exists (
      select 1 from public.regular_meetings
      where meeting_date = selected_date or coalesce(confirmation_date, meeting_date - 1) = request_day
    ) then raise invalid_parameter_value; end if;
  end if;
  update public.regular_meeting_settings set next_meeting_date = selected_date where singleton;
end $$;

create or replace function public.read_regular_meetings(actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'singleton' from public.regular_meeting_settings s),
    'meetings', coalesce((select jsonb_agg(to_jsonb(m) order by m.meeting_date desc) from (
      select meeting_date, state, notion_url, slack_ts, channel_id, reminder_state from public.regular_meetings
      order by meeting_date desc limit 8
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
  where state = 'approved' and meeting_date + time '21:00' <= local_time;

  if not coalesce(settings.enabled, false) then return null; end if;
  if selected_day is null and extract(isodow from local_day) = 2 and local_hour >= time '09:00' then
    if not exists (
      select 1 from public.regular_meetings where coalesce(confirmation_date, meeting_date - 1) = local_day
    ) then
      insert into public.regular_meetings(meeting_date, confirmation_date, approver_id, channel_id)
      values (
        case when settings.next_meeting_date between local_day + 1 and local_day + 7
          then settings.next_meeting_date else local_day + 1 end,
        local_day, settings.approver_id, settings.channel_id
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
      and meeting_date + time '21:00' > local_time)
  order by meeting_date for update skip locked limit 1;
  if not found then return null; end if;

  update public.regular_meetings m
  set state = case meeting.state when 'queued' then 'requesting' else 'publishing' end, started_at = at_time
  where m.meeting_date = meeting.meeting_date returning m.* into meeting;
  return to_jsonb(meeting);
end $$;

create or replace function public.decide_regular_meeting(day date, member_id text, confirmed boolean,
  at_time timestamptz default statement_timestamp())
returns text language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  decision text := case when confirmed then 'approved' else 'skipped' end;
  current_state text;
  request_day date;
begin
  select state, coalesce(confirmation_date, meeting_date - 1) into current_state, request_day
  from public.regular_meetings
  where meeting_date = day and approver_id = member_id for update;
  if not found then return 'unchanged'; end if;

  if local_time >= (request_day + 1)::timestamp and current_state in ('requesting', 'awaiting', 'expired') then
    update public.regular_meetings set state = 'expired' where meeting_date = day;
    return 'expired';
  end if;

  -- Slack can display the DM before the sender records its receipt. A response received
  -- before midnight can also finish its database write just after the expiry job.
  if (current_state in ('requesting', 'awaiting') or
      (current_state = 'expired' and statement_timestamp() < (((request_day + 1)::timestamp at time zone 'Asia/Seoul') + interval '30 seconds')))
      and local_time >= request_day + time '09:00' then
    update public.regular_meetings set state = decision where meeting_date = day;
    return decision;
  end if;
  return 'unchanged';
end $$;

create function public.claim_regular_meeting_reminder(at_time timestamptz default statement_timestamp())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  meeting public.regular_meetings%rowtype;
  enabled boolean;
begin
  update public.regular_meetings set reminder_state = 'needs_review'
  where reminder_state = 'sending' and reminder_started_at <= at_time - interval '2 minutes';

  if local_time::time < time '09:00' or local_time::time >= time '21:00' then return null; end if;
  select s.enabled into enabled from public.regular_meeting_settings s where singleton for share;
  if not coalesce(enabled, false) then return null; end if;

  select * into meeting from public.regular_meetings
  where meeting_date = local_time::date and confirmation_date is not null
    and state = 'sent' and reminder_state is null
  for update skip locked;
  if not found then return null; end if;

  update public.regular_meetings set reminder_state = 'sending', reminder_started_at = at_time
  where meeting_date = meeting.meeting_date returning * into meeting;
  return jsonb_build_object('meeting_date', meeting.meeting_date, 'channel_id', meeting.channel_id,
    'notion_url', meeting.notion_url);
end $$;

create function public.finish_regular_meeting_reminder(day date, message_ts text default null)
returns void language sql security definer set search_path = '' as $$
  update public.regular_meetings
  set reminder_state = case when message_ts is null then 'needs_review' else 'sent' end,
    reminder_slack_ts = message_ts
  where meeting_date = day and reminder_state = 'sending';
$$;

revoke execute on function public.save_regular_meeting_settings(uuid,boolean,text,text,date),
  public.claim_regular_meeting_reminder(timestamptz), public.finish_regular_meeting_reminder(date,text)
  from public, anon, authenticated;
grant execute on function public.save_regular_meeting_settings(uuid,boolean,text,text,date),
  public.claim_regular_meeting_reminder(timestamptz), public.finish_regular_meeting_reminder(date,text)
  to service_role;

commit;
