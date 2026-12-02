create function public.queue_reviewed_submission_publication(
  actor uuid, selected_team uuid, link_ids uuid[], fingerprint text, expected_versions jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  eligible uuid[];
  actual_versions jsonb;
begin
  perform public.require_admin(actor, 'content');

  if selected_team is not null then
    -- Issuance and publication already lock the team before its links.
    perform 1 from public.submission_teams t where t.id = selected_team for update;
    if not found then raise serialization_failure; end if;
    perform l.id from public.content_submission_links l
      where l.team_id = selected_team and l.revoked_at is null
        and not exists (select 1 from public.content_submission_decisions d where d.link_id = l.id)
      order by l.id for update;

    select array_agg(l.id order by l.id) into eligible
      from public.content_submission_links l
      where l.team_id = selected_team and l.submitted_at is not null and l.revoked_at is null
        and not exists (select 1 from public.content_submission_decisions d where d.link_id = l.id)
        and (l.id = any(link_ids) or not exists (
          select 1 from public.submission_publication_links p
          join public.submission_publication_jobs j on j.id = p.job_id
          where p.link_id = l.id and j.state in ('queued', 'processing')
        ));

    if eligible is distinct from (select array_agg(id order by id) from unnest(link_ids) as ids(id)) then
      raise serialization_failure;
    end if;
  else
    if cardinality(link_ids) <> 1 then raise invalid_parameter_value; end if;
    perform 1 from public.content_submission_links l
      where l.id = link_ids[1] and l.kind = 'organizer' and l.revoked_at is null
      for update;
    if not found then raise serialization_failure; end if;
  end if;

  select jsonb_object_agg(r->'submission'->>'id', jsonb_build_array(
    r->'current'->'revisionId', r->'editor'->'revisionId', r->'editor'->'editNumber'
  )) into actual_versions from jsonb_array_elements(public.admin_submission_review(actor, link_ids)) r;
  if actual_versions is distinct from expected_versions then raise serialization_failure; end if;

  return public.queue_submission_publication(actor, link_ids, fingerprint);
end
$$;

revoke execute on function public.queue_reviewed_submission_publication(uuid,uuid,uuid[],text,jsonb) from public, anon, authenticated;
grant execute on function public.queue_reviewed_submission_publication(uuid,uuid,uuid[],text,jsonb) to service_role;
