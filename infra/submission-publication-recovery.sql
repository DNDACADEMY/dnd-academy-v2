-- Run on the Supabase project used by the corresponding web deployment.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'dnd-submission-publication-recovery',
  '* * * * *',
  $job$
  with config as (
    select
      max(decrypted_secret) filter (where name = 'dnd_submission_recovery_url') as url,
      max(decrypted_secret) filter (where name = 'dnd_submission_recovery_worker_secret') as worker_secret,
      max(decrypted_secret) filter (where name = 'dnd_submission_recovery_preview_bypass') as preview_bypass
    from vault.decrypted_secrets
    where name in (
      'dnd_submission_recovery_url',
      'dnd_submission_recovery_worker_secret',
      'dnd_submission_recovery_preview_bypass'
    )
  )
  select net.http_post(
    url := config.url,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || config.worker_secret,
      'x-vercel-protection-bypass', config.preview_bypass
    )),
    timeout_milliseconds := 65000
  )
  from config
  where config.url like 'https://%'
    and nullif(config.worker_secret, '') is not null
    and exists (
      select 1 from public.submission_publication_jobs
      where (state = 'queued' and created_at <= statement_timestamp() - interval '30 seconds')
         or (state = 'processing' and lease_until <= statement_timestamp())
    );
  $job$
);
