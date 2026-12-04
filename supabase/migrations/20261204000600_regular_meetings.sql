begin;

create table public.regular_meeting_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null,
  approver_id text not null check (approver_id ~ '^[UW][A-Z0-9]{2,49}$'),
  channel_id text not null check (channel_id ~ '^[CG][A-Z0-9]{2,49}$')
);

create table public.regular_meetings (
  meeting_date date primary key check (extract(isodow from meeting_date) = 3),
  approver_id text not null,
  channel_id text not null,
  state text not null default 'queued' check (state in (
    'queued', 'requesting', 'awaiting', 'approved', 'skipped', 'expired', 'disabled', 'publishing', 'sent', 'needs_review'
  )),
  started_at timestamptz,
  notion_url text,
  slack_ts text
);

alter table public.regular_meeting_settings enable row level security;
alter table public.regular_meetings enable row level security;
revoke all on public.regular_meeting_settings, public.regular_meetings from public, anon, authenticated;

create function public.read_regular_meetings(actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'singleton' from public.regular_meeting_settings s),
    'meetings', coalesce((select jsonb_agg(to_jsonb(m) order by m.meeting_date desc) from (
      select meeting_date, state, notion_url, slack_ts, channel_id from public.regular_meetings
      order by meeting_date desc limit 8
    ) m), '[]'::jsonb)
  );
end $$;

create function public.save_regular_meeting_settings(actor uuid, active boolean, member_id text, destination text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin(actor, 'content');
  insert into public.regular_meeting_settings(enabled, approver_id, channel_id)
  values (active, member_id, destination)
  on conflict (singleton) do update
  set enabled = excluded.enabled, approver_id = excluded.approver_id, channel_id = excluded.channel_id;
  if not active then
    update public.regular_meetings set state = 'disabled' where state in ('queued', 'requesting', 'awaiting', 'approved');
  end if;
  insert into public.admin_audit(actor, operation, target) values (actor, 'regular-meeting.configure', destination);
end $$;

create function public.claim_regular_meeting(at_time timestamptz default statement_timestamp(), selected_day date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  local_day date := local_time::date;
  local_hour time := local_time::time;
  meeting public.regular_meetings%rowtype;
  settings public.regular_meeting_settings%rowtype;
begin
  -- Hold the same lock as the settings writer until the job is claimed.
  select * into settings from public.regular_meeting_settings where singleton for share;
  update public.regular_meetings set state = 'needs_review'
  where state in ('requesting', 'publishing') and started_at <= at_time - interval '2 minutes';

  update public.regular_meetings set state = 'expired'
  where state in ('queued', 'awaiting') and meeting_date <= local_day;

  update public.regular_meetings set state = 'needs_review'
  where state = 'approved' and meeting_date + time '21:00' <= local_time;

  if not coalesce(settings.enabled, false) then return null; end if;
  if selected_day is null and extract(isodow from local_day) = 2 and local_hour >= time '09:00' then
    insert into public.regular_meetings(meeting_date, approver_id, channel_id)
    values (local_day + 1, settings.approver_id, settings.channel_id)
    on conflict do nothing;
  end if;

  select * into meeting from public.regular_meetings
  where (selected_day is null and state = 'queued'
      and meeting_date - 1 + time '09:00' <= local_time and meeting_date > local_day)
     or (state = 'approved' and (selected_day is null or meeting_date = selected_day)
      and meeting_date + time '21:00' > local_time)
  order by meeting_date for update skip locked limit 1;
  if not found then return null; end if;

  update public.regular_meetings m
  set state = case meeting.state when 'queued' then 'requesting' else 'publishing' end, started_at = at_time
  where m.meeting_date = meeting.meeting_date returning m.* into meeting;
  return to_jsonb(meeting);
end $$;

create function public.decide_regular_meeting(day date, member_id text, confirmed boolean,
  at_time timestamptz default statement_timestamp())
returns text language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := at_time at time zone 'Asia/Seoul';
  decision text := case when confirmed then 'approved' else 'skipped' end;
  current_state text;
begin
  select state into current_state from public.regular_meetings
  where meeting_date = day and approver_id = member_id for update;
  if not found then return 'unchanged'; end if;

  if local_time >= day::timestamp and current_state in ('requesting', 'awaiting', 'expired') then
    update public.regular_meetings set state = 'expired' where meeting_date = day;
    return 'expired';
  end if;

  -- Slack can display the DM before the sender records its receipt. A response received
  -- before midnight can also finish its database write just after the expiry job.
  if (current_state in ('requesting', 'awaiting') or
      (current_state = 'expired' and statement_timestamp() < ((day::timestamp at time zone 'Asia/Seoul') + interval '30 seconds')))
      and local_time >= day - 1 + time '09:00' then
    update public.regular_meetings set state = decision where meeting_date = day;
    return decision;
  end if;
  return 'unchanged';
end $$;

create function public.finish_regular_meeting(day date, expected text, outcome text,
  page_url text default null, message_ts text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if expected is null or outcome is null or not ((expected = 'requesting' and outcome = 'awaiting') or
      (expected = 'publishing' and page_url is not null
        and (outcome = 'publishing' or (outcome = 'sent' and message_ts is not null))) or
      (expected in ('requesting', 'publishing') and outcome = 'needs_review')) then
    raise invalid_parameter_value;
  end if;
  update public.regular_meetings set state = outcome, notion_url = coalesce(page_url, notion_url), slack_ts = message_ts
  where meeting_date = day and state = expected;
end $$;

revoke execute on function public.read_regular_meetings(uuid),
  public.save_regular_meeting_settings(uuid,boolean,text,text),
  public.claim_regular_meeting(timestamptz,date), public.decide_regular_meeting(date,text,boolean,timestamptz),
  public.finish_regular_meeting(date,text,text,text,text) from public, anon, authenticated;
grant execute on function public.read_regular_meetings(uuid),
  public.save_regular_meeting_settings(uuid,boolean,text,text),
  public.claim_regular_meeting(timestamptz,date), public.decide_regular_meeting(date,text,boolean,timestamptz),
  public.finish_regular_meeting(date,text,text,text,text) to service_role;

commit;
