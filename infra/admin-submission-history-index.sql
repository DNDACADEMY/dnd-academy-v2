-- Run with autocommit before applying the submission history migration in production.
-- Keep the existing history index through deployment verification.
create index concurrently if not exists submission_link_organizer_history_cursor
  on public.content_submission_links (created_at desc, id desc) where kind = 'organizer';
