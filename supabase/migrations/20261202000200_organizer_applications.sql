create table public.organizer_application_sync (
  source_key text primary key check (source_key ~ '^[0-9a-f]{64}$'),
  attempted_slot timestamptz not null,
  attempted_at timestamptz not null default statement_timestamp(),
  successful_slot timestamptz,
  synced_at timestamptz,
  check ((successful_slot is null) = (synced_at is null)),
  check (successful_slot <= attempted_slot)
);

create table public.organizer_application_snapshot (
  source_key text not null references public.organizer_application_sync on delete cascade,
  source_row integer not null check (source_row >= 2),
  submitted_at timestamptz not null,
  name_ciphertext text,
  position text check (char_length(position) between 1 and 160),
  primary key (source_key, source_row)
);

create index organizer_application_snapshot_recent
  on public.organizer_application_snapshot (source_key, submitted_at desc, source_row desc);

alter table public.organizer_application_sync enable row level security;
alter table public.organizer_application_snapshot enable row level security;
revoke all on public.organizer_application_sync, public.organizer_application_snapshot from public, anon, authenticated;
grant select, insert, update on public.organizer_application_sync to service_role;
grant select, insert, delete on public.organizer_application_snapshot to service_role;

-- A null observation records a failure. A successful empty sheet is an empty array.
create function public.save_organizer_application_snapshot(source text, slot timestamptz, observation jsonb)
returns boolean language plpgsql set search_path = '' as $$
begin
  if slot is distinct from date_trunc('hour', statement_timestamp(), 'UTC') then return false; end if;

  insert into public.organizer_application_sync as s (
    source_key, attempted_slot, successful_slot, synced_at
  ) values (
    source, slot, case when observation is not null then slot end,
    case when observation is not null then statement_timestamp() end
  ) on conflict (source_key) do update set
    attempted_slot = excluded.attempted_slot,
    attempted_at = excluded.attempted_at,
    successful_slot = coalesce(excluded.successful_slot, s.successful_slot),
    synced_at = coalesce(excluded.synced_at, s.synced_at)
  where s.attempted_slot <= excluded.attempted_slot
    and (s.successful_slot is null or s.successful_slot < excluded.attempted_slot);

  if not found then return false; end if;
  if observation is null then return true; end if;

  delete from public.organizer_application_snapshot where source_key = source;
  insert into public.organizer_application_snapshot (source_key, source_row, submitted_at, name_ciphertext, position)
  select source, r."row", r."submittedAt", r."nameCiphertext", r.position
  from jsonb_to_recordset(observation) r("row" integer, "submittedAt" timestamptz, "nameCiphertext" text, position text);
  return true;
end
$$;

create function public.read_organizer_application_dashboard(actor uuid, source text, page integer)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform public.require_admin(actor, 'admissions');
  return (
    select jsonb_build_object(
      'attemptedSlot', s.attempted_slot, 'attemptedAt', s.attempted_at,
      'successfulSlot', s.successful_slot, 'syncedAt', s.synced_at,
      'total', (select count(*) from public.organizer_application_snapshot where source_key = source),
      'positions', (
        select coalesce(jsonb_agg(to_jsonb(p) order by p.count desc, p.position nulls last), '[]'::jsonb)
        from (
          select position, count(*) from public.organizer_application_snapshot
          where source_key = source group by position
        ) p
      ),
      'rows', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'row', r.source_row, 'submittedAt', r.submitted_at, 'nameCiphertext', r.name_ciphertext, 'position', r.position
        ) order by r.submitted_at desc, r.source_row desc), '[]'::jsonb)
        from (
          select source_row, submitted_at, name_ciphertext, position
          from public.organizer_application_snapshot where source_key = source
          order by submitted_at desc, source_row desc limit 50 offset ((page::bigint - 1) * 50)
        ) r
      )
    )
    from public.organizer_application_sync s where s.source_key = source
  );
end
$$;

revoke execute on function public.save_organizer_application_snapshot(text,timestamptz,jsonb),
  public.read_organizer_application_dashboard(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.save_organizer_application_snapshot(text,timestamptz,jsonb),
  public.read_organizer_application_dashboard(uuid,text,integer) to service_role;
