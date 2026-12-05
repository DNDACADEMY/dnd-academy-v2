-- Apply the receipt worker migration and set the environment-specific Vault secrets first.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-slack-notice-receipts',
  '* * * * *',
  $job$
  with config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_slack_notice_receipts_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_slack_notice_receipts_worker_secret') as secret,
      max(decrypted_secret) filter (where name = 'dnd_slack_notice_receipts_preview_bypass') as bypass
    from vault.decrypted_secrets
    where name in ('dnd_slack_notice_receipts_url', 'dnd_slack_notice_receipts_worker_secret', 'dnd_slack_notice_receipts_preview_bypass')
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
  from config
  where config.url like 'https://%'
    and nullif(config.secret, '') is not null
    and exists (select 1 from public.due_slack_notice_receipt_targets(1));
  $job$
);
