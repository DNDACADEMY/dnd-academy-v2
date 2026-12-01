create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-admission-application-counts',
  '0 * * * *',
  $job$
  with config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_application_counts_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_application_counts_worker_secret') as worker_secret,
      max(decrypted_secret) filter (where name = 'dnd_application_counts_preview_bypass') as preview_bypass
    from vault.decrypted_secrets
    where name in ('dnd_application_counts_url', 'dnd_application_counts_worker_secret', 'dnd_application_counts_preview_bypass')
  ), slot as (
    select date_trunc('hour', statement_timestamp(), 'UTC') as hour_at
  )
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || config.worker_secret,
      'x-vercel-protection-bypass', config.preview_bypass
    )),
    body := jsonb_build_object('hourAt', slot.hour_at),
    timeout_milliseconds := 65000
  )
  from config cross join slot
  where config.url like 'https://%'
    and nullif(config.worker_secret, '') is not null
    and public.application_count_snapshot_target(slot.hour_at) is not null;
  $job$
);
