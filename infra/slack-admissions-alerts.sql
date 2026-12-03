-- Apply the Slack scheduling migration and add the worker's Vault secrets first.
-- Reconcile the daily Cron with the saved administrator setting.
select public.sync_slack_admissions_schedule();
