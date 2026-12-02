create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-organizer-application-sync',
  '0 * * * *',
  $job$
  with config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_organizer_applications_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_organizer_applications_worker_secret') as worker_secret,
      max(decrypted_secret) filter (where name = 'dnd_organizer_applications_preview_bypass') as preview_bypass
    from vault.decrypted_secrets
    where name in ('dnd_organizer_applications_url', 'dnd_organizer_applications_worker_secret', 'dnd_organizer_applications_preview_bypass')
  )
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || config.worker_secret,
      'x-vercel-protection-bypass', config.preview_bypass
    )),
    body := jsonb_build_object('hourAt', date_trunc('hour', statement_timestamp(), 'UTC')),
    timeout_milliseconds := 65000
  )
  from config
  where config.url like 'https://%'
    and nullif(config.worker_secret, '') is not null;
  $job$
);
