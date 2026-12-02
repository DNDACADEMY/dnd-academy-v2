-- Keeping the cutoff on the source row protects it from hourly snapshot replacement.
alter table public.organizer_application_sync
  add column visible_after timestamptz not null default '-infinity';

create or replace function public.read_organizer_application_dashboard(actor uuid, source text, page integer)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  return (
    select jsonb_build_object(
      'attemptedSlot', s.attempted_slot, 'attemptedAt', s.attempted_at,
      'successfulSlot', s.successful_slot, 'syncedAt', s.synced_at,
      'total', (select count(*) from public.organizer_application_snapshot where source_key = source and submitted_at > s.visible_after),
      'positions', (
        select coalesce(jsonb_agg(to_jsonb(p) order by p.count desc, p.position nulls last), '[]'::jsonb)
        from (
          select position, count(*) from public.organizer_application_snapshot
          where source_key = source and submitted_at > s.visible_after group by position
        ) p
      ),
      'rows', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'row', r.source_row, 'submittedAt', r.submitted_at, 'nameCiphertext', r.name_ciphertext, 'position', r.position
        ) order by r.submitted_at desc, r.source_row desc), '[]'::jsonb)
        from (
          select source_row, submitted_at, name_ciphertext, position
          from public.organizer_application_snapshot where source_key = source and submitted_at > s.visible_after
          order by submitted_at desc, source_row desc limit 50 offset ((page::bigint - 1) * 50)
        ) r
      )
    )
    from public.organizer_application_sync s where s.source_key = source
  );
end
$$;
