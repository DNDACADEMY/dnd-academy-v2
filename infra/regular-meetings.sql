-- Apply the regular meeting migration and set environment-specific Vault secrets first.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-regular-meetings',
  '*/5 * * * *',
  $job$
  with slot as (
    select statement_timestamp() at time zone 'Asia/Seoul' as local_time
  ), config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_regular_meetings_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_regular_meetings_worker_secret') as secret,
      max(decrypted_secret) filter (where name = 'dnd_regular_meetings_preview_bypass') as bypass
    from vault.decrypted_secrets
    where name in ('dnd_regular_meetings_url', 'dnd_regular_meetings_worker_secret', 'dnd_regular_meetings_preview_bypass')
  )
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || config.secret,
      'x-vercel-protection-bypass', config.bypass
    )),
    body := '{}'::jsonb,
    timeout_milliseconds := 65000
  )
  from config, slot
  where config.url like 'https://%'
    and nullif(config.secret, '') is not null
    and (
      (extract(isodow from slot.local_time) = 2 and slot.local_time::time >= time '09:00'
        and exists (select 1 from public.regular_meeting_settings where enabled)
        and not exists (select 1 from public.regular_meetings
          where coalesce(confirmation_date, meeting_date - 1) = slot.local_time::date))
      or exists (
        select 1 from public.regular_meetings
        where state in ('queued', 'approved')
          or (state = 'awaiting' and coalesce(confirmation_date, meeting_date - 1) < slot.local_time::date)
          or (state in ('requesting', 'publishing') and started_at <= statement_timestamp() - interval '2 minutes')
          or (state = 'sent' and confirmation_date is not null and reminder_state is null
            and meeting_date = slot.local_time::date
            and slot.local_time::time >= time '09:00' and slot.local_time::time < meeting_time
            and exists (select 1 from public.regular_meeting_settings where enabled))
          or (reminder_state = 'sending' and reminder_started_at <= statement_timestamp() - interval '2 minutes')
      )
    );
  $job$
);
