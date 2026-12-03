create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-slack-admissions-alerts',
  '*/5 * * * *',
  $job$
  with config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_slack_admissions_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_slack_admissions_worker_secret') as secret,
      max(decrypted_secret) filter (where name = 'dnd_slack_admissions_preview_bypass') as preview_bypass
    from vault.decrypted_secrets
    where name in ('dnd_slack_admissions_url', 'dnd_slack_admissions_worker_secret', 'dnd_slack_admissions_preview_bypass')
  )
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Authorization', 'Bearer ' || config.secret,
      'x-vercel-protection-bypass', config.preview_bypass
    )),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from config
  where config.url like 'https://%' and nullif(config.secret, '') is not null
    and exists (select 1 from public.slack_admissions_settings where enabled);
  $job$
);
