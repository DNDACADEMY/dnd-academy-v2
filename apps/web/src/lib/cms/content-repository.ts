import 'server-only';
import { sql } from 'drizzle-orm';

import type { ContentKind, ContentRecord, ContentSummary } from './content-contract';
import { cmsDb, type CmsExecutor, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import { DatabaseError } from './supabase';

function revisionTable(kind: ContentKind) {
  return kind === 'project' ? 'project_revisions' : kind === 'organizer' ? 'organizer_revisions' : 'review_revisions';
}

function parentTable(kind: ContentKind) {
  return kind === 'project' ? 'projects' : kind === 'organizer' ? 'organizers' : 'reviews';
}

function linksTable(kind: ContentKind) {
  return kind === 'project'
    ? 'project_revision_links'
    : kind === 'organizer'
      ? 'organizer_revision_links'
      : 'review_revision_links';
}

function skillsTable(kind: Exclude<ContentKind, 'review'>) {
  return kind === 'project' ? 'project_revision_skills' : 'organizer_revision_skills';
}

export async function loadContentData(
  executor: CmsExecutor,
  kind: ContentKind,
  revisionId: number,
): Promise<ContentRecord> {
  const linkSql = sql.raw(`public.${linksTable(kind)}`);
  const linkRows = (await executor.execute(sql`
    select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'url', url) order by ordinal), '[]'::jsonb) as links
    from ${linkSql}
    where revision_id = ${revisionId}
  `)) as unknown as [{ links: ContentRecord['links'] }];
  const links = linkRows[0].links;

  if (kind === 'project') {
    const rows = (await executor.execute(sql`
      select jsonb_build_object(
        'id', p.parent_id, 'editNumber', p.edit_number, 'revisionId', p.id,
        'name', p.name, 'title', p.title, 'description', p.description, 'cohort', c.ordinal,
        'thumbnailId', p.thumbnail_id, 'pdfId', p.pdf_id,
        'legacyThumbnail', p.legacy_thumbnail, 'legacyPdf', p.legacy_pdf,
        'images', coalesce((
          select jsonb_agg(jsonb_build_object('mediaId', media_id, 'legacyUrl', legacy_url) order by ordinal)
          from public.project_revision_images where revision_id = p.id
        ), '[]'::jsonb),
        'skills', coalesce((
          select jsonb_agg(s.label order by x.ordinal)
          from public.project_revision_skills x join public.skills s on s.id = x.skill_id
          where x.revision_id = p.id
        ), '[]'::jsonb)
      ) as record
      from public.project_revisions p
      join public.cohorts c on c.id = p.cohort_id
      where p.id = ${revisionId}
    `)) as unknown as { record: ContentRecord }[];
    return { ...rows[0].record, links };
  }

  if (kind === 'organizer') {
    const rows = (await executor.execute(sql`
      select jsonb_build_object(
        'id', o.parent_id, 'editNumber', o.edit_number, 'revisionId', o.id,
        'name', o.name, 'author', o.author, 'position', o.position,
        'description', o.introduction, 'mbti', o.mbti, 'emoji', o.emoji,
        'isArchived', o.is_archived, 'thumbnailId', o.thumbnail_id, 'legacyThumbnail', o.legacy_thumbnail,
        'details', coalesce((
          select jsonb_agg(jsonb_build_object('kind', d.kind, 'body', d.body) order by d.kind, d.ordinal)
          from public.organizer_revision_details d where d.revision_id = o.id
        ), '[]'::jsonb),
        'skills', coalesce((
          select jsonb_agg(s.label order by x.ordinal)
          from public.organizer_revision_skills x join public.skills s on s.id = x.skill_id
          where x.revision_id = o.id
        ), '[]'::jsonb)
      ) as record
      from public.organizer_revisions o
      where o.id = ${revisionId}
    `)) as unknown as { record: ContentRecord }[];
    return { ...rows[0].record, links };
  }

  const rows = (await executor.execute(sql`
    select jsonb_build_object(
      'id', r.parent_id, 'editNumber', r.edit_number, 'revisionId', r.id,
      'name', r.name, 'position', r.position, 'description', r.body, 'cohort', c.ordinal,
      'projectId', r.project_id, 'originalProjectName', r.original_project_name
    ) as record
    from public.review_revisions r
    left join public.cohorts c on c.id = r.cohort_id
    where r.id = ${revisionId}
  `)) as unknown as { record: ContentRecord }[];
  return { ...rows[0].record, links };
}

export async function readPublishedContentInTx(
  executor: CmsExecutor,
  kind: ContentKind,
  selectedId?: number,
): Promise<ContentRecord[]> {
  const table = sql.raw(`public.${revisionTable(kind)}`);
  const rows = (await executor.execute(sql`
    select id::bigint as id
    from ${table}
    where state = 'published' and (${selectedId ?? null}::int is null or parent_id = ${selectedId ?? null}::int)
    order by parent_id
  `)) as unknown as { id: string | number }[];
  return Promise.all(rows.map(({ id }) => loadContentData(executor, kind, Number(id))));
}

export async function readPublishedContentRows(kind: ContentKind, selectedId?: number): Promise<ContentRecord[]> {
  return withDbError(() => readPublishedContentInTx(cmsDb(), kind, selectedId));
}

export async function readPublishedProjectName(projectId: number): Promise<string | null> {
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select name from public.project_revisions
      where state = 'published' and parent_id = ${projectId}
      limit 1
    `),
  )) as unknown as { name: string }[];
  return rows.at(0)?.name ?? null;
}

export async function readEditableContentInTx(
  executor: CmsExecutor,
  kind: ContentKind,
  selectedId?: number,
): Promise<ContentRecord[]> {
  const table = sql.raw(`public.${revisionTable(kind)}`);
  const organizerFilter =
    kind === 'organizer'
      ? sql.raw('and exists (select 1 from public.organizers o where o.id = r.parent_id and o.deleted_at is null)')
      : sql.raw('');
  const revisions = (await executor.execute(sql`
    select
      revisions.id::bigint as id,
      revisions.state::text as state,
      (select p.id::bigint from ${table} p where p.parent_id = revisions.parent_id and p.state = 'published') as live_revision_id,
      (select p.edit_number::int from ${table} p where p.parent_id = revisions.parent_id and p.state = 'published') as live_edit_number
    from (
      select distinct on (parent_id) id, state, parent_id
      from ${table} r
      where (${selectedId ?? null}::int is null or parent_id = ${selectedId ?? null}::int)
        ${organizerFilter}
      order by parent_id, state, version desc
    ) revisions
    order by parent_id
  `)) as unknown as {
    id: string | number;
    state: ContentRecord['state'];
    live_revision_id: string | number | null;
    live_edit_number: number | null;
  }[];

  return Promise.all(
    revisions.map(async (rev) => ({
      ...(await loadContentData(executor, kind, Number(rev.id))),
      state: rev.state,
      liveRevisionId: rev.live_revision_id !== null ? Number(rev.live_revision_id) : null,
      liveEditNumber: rev.live_edit_number,
    })),
  );
}

export async function readEditableContent(actor: string, kind: ContentKind, id?: number): Promise<ContentRecord[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      return readEditableContentInTx(tx, kind, id);
    }),
  );
}

export async function readContentWorkspace(
  actor: string,
  kind: ContentKind,
  selectedId: number | null,
): Promise<{ rows: ContentSummary[]; initial: ContentRecord | null }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const table = sql.raw(`public.${revisionTable(kind)}`);
      const authorColumn = sql.raw(kind === 'organizer' ? 'r.author' : 'null::text');
      const positionColumn = sql.raw(kind !== 'project' ? 'r.position' : 'null::text');
      const cohortColumn = sql.raw(kind === 'organizer' ? 'null::integer' : 'c.ordinal');
      const activityColumn = sql.raw(kind === 'organizer' ? 'coalesce(p.is_archived, r.is_archived)' : 'null::boolean');
      const organizerJoin = sql.raw(
        kind === 'organizer' ? 'join public.organizers o on o.id = r.parent_id and o.deleted_at is null' : '',
      );
      const cohortJoin = sql.raw(kind === 'organizer' ? '' : 'left join public.cohorts c on c.id = r.cohort_id');

      const [summaryResult, initialRows] = await Promise.all([
        tx.execute(sql`
          select coalesce(jsonb_agg(to_jsonb(summary) order by summary.id), '[]'::jsonb) as rows
          from (
            select distinct on (r.parent_id)
              r.parent_id as id, r.name, r.state,
              p.id as "liveRevisionId", ${authorColumn} as author,
              ${positionColumn} as position, ${cohortColumn} as cohort,
              ${activityColumn} as "isArchived"
            from ${table} r
            left join ${table} p on p.parent_id = r.parent_id and p.state = 'published'
            ${organizerJoin}
            ${cohortJoin}
            order by r.parent_id, r.state, r.version desc
          ) summary
        `) as unknown as Promise<[{ rows: ContentSummary[] }]>,
        selectedId !== null ? readEditableContentInTx(tx, kind, selectedId) : Promise.resolve([]),
      ]);
      return {
        rows: summaryResult[0].rows,
        initial: initialRows[0] ?? null,
      };
    }),
  );
}

export async function writeContentRecordInTx(
  tx: CmsExecutor,
  input: {
    actor: string;
    kind: ContentKind;
    selectedId: number | null;
    expectedRevision: number | null;
    expectedEdit: number | null;
    operation: 'save' | 'publish' | 'unpublish';
    payload: unknown;
  },
): Promise<{ id: number; revisionId: number; editNumber: number }> {
  const { actor, kind, selectedId, expectedRevision, expectedEdit, operation, payload } = input;
  const pTable = sql.raw(`public.${parentTable(kind)}`);
  const rTable = sql.raw(`public.${revisionTable(kind)}`);
  const lTable = sql.raw(`public.${linksTable(kind)}`);
  await requireAdmin(tx, actor, 'content');
  let parent = selectedId;
  if (parent === null) {
    if (operation !== 'save') throw new DatabaseError('22023');
    const created = (await tx.execute(
      sql`insert into ${pTable} default values returning id::int as id`,
    )) as unknown as [{ id: number }];
    parent = created[0].id;
  }
  const locked = (await tx.execute(
    sql`select id::int as id from ${pTable} where id = ${parent} for update`,
  )) as unknown as {
    id: number;
  }[];
  if (!locked.length) throw new DatabaseError('P0002');

  const latestRows =
    operation === 'unpublish'
      ? ((await tx.execute(sql`
              select id::bigint as id, edit_number::int as edit_number, state::text as state
              from ${rTable} where parent_id = ${parent} and state = 'published'
            `)) as unknown as { id: string | number; edit_number: number; state: string }[])
      : ((await tx.execute(sql`
              select id::bigint as id, edit_number::int as edit_number, state::text as state
              from ${rTable} where parent_id = ${parent} order by state, version desc limit 1
            `)) as unknown as { id: string | number; edit_number: number; state: string }[]);

  const current = latestRows.at(0);
  let revision = current ? Number(current.id) : null;
  let edit = current ? current.edit_number : null;
  const state = current?.state ?? null;
  if (expectedRevision !== revision || expectedEdit !== edit) throw new DatabaseError('40001');

  if (operation === 'save') {
    const data = payload as Record<string, unknown>;
    const thumbnail = (data.thumbnailId as string | null | undefined) ?? null;
    const pdf = (data.pdfId as string | null | undefined) ?? null;
    let cohortId: number | null = null;
    if (data.cohort != null) {
      const cRows = (await tx.execute(sql`
            select id::bigint as id from public.cohorts where ordinal = ${Number(data.cohort)}
          `)) as unknown as { id: string | number }[];
      if (!cRows.length) throw new DatabaseError('P0002');
      cohortId = Number(cRows[0].id);
    }

    let versionNumber: number;
    if (state !== 'draft') {
      const [{ next_version }] = (await tx.execute(sql`
            select coalesce(max(version), 0) + 1 as next_version from ${rTable} where parent_id = ${parent}
          `)) as unknown as [{ next_version: number }];
      versionNumber = Number(next_version);
      edit = 1;
    } else {
      const deleted = (await tx.execute(sql`
            delete from ${rTable} where id = ${revision} returning version::int as version, (edit_number + 1)::int as next_edit
          `)) as unknown as [{ version: number; next_edit: number }];
      versionNumber = deleted[0].version;
      edit = deleted[0].next_edit;
    }

    if (kind === 'project') {
      const inserted = (await tx.execute(sql`
            insert into public.project_revisions (
              parent_id, version, edit_number, editor, state, name, title, description, cohort_id,
              thumbnail_id, pdf_id, legacy_thumbnail, legacy_pdf
            ) values (
              ${parent}, ${versionNumber}, ${edit}, ${actor}::uuid, 'draft',
              ${data.name as string}, ${data.title as string}, ${data.description as string}, ${cohortId},
              ${thumbnail}::uuid, ${pdf}::uuid, ${(data.legacyThumbnail as string | null) ?? null}, ${(data.legacyPdf as string | null) ?? null}
            ) returning id::bigint as id
          `)) as unknown as [{ id: string | number }];
      revision = Number(inserted[0].id);
      const images = (data.images as { mediaId: string | null; legacyUrl: string | null }[] | undefined) ?? [];
      for (let i = 0; i < images.length; i++) {
        await tx.execute(sql`
              insert into public.project_revision_images (revision_id, ordinal, media_id, legacy_url)
              values (${revision}, ${i}, ${images[i].mediaId}::uuid, ${images[i].legacyUrl})
            `);
      }
    } else if (kind === 'organizer') {
      const inserted = (await tx.execute(sql`
            insert into public.organizer_revisions (
              parent_id, version, edit_number, editor, state, name, author, position, introduction,
              mbti, emoji, is_archived, thumbnail_id, legacy_thumbnail
            ) values (
              ${parent}, ${versionNumber}, ${edit}, ${actor}::uuid, 'draft',
              ${data.name as string}, ${data.author as string}, ${data.position as string}, ${data.description as string},
              ${(data.mbti as string | null) ?? null}, ${(data.emoji as string | null) ?? null}, ${Boolean(data.isArchived)},
              ${thumbnail}::uuid, ${(data.legacyThumbnail as string | null) ?? null}
            ) returning id::bigint as id
          `)) as unknown as [{ id: string | number }];
      revision = Number(inserted[0].id);
      const details = (data.details as { kind: string; body: string }[] | undefined) ?? [];
      for (let i = 0; i < details.length; i++) {
        await tx.execute(sql`
              insert into public.organizer_revision_details (revision_id, kind, ordinal, body)
              values (${revision}, ${details[i].kind}, ${i}, ${details[i].body})
            `);
      }
    } else {
      const inserted = (await tx.execute(sql`
            insert into public.review_revisions (
              parent_id, version, edit_number, editor, state, name, position, body, cohort_id, project_id, original_project_name
            ) values (
              ${parent}, ${versionNumber}, ${edit}, ${actor}::uuid, 'draft',
              ${data.name as string}, ${data.position as string}, ${data.description as string},
              ${cohortId}, ${(data.projectId as number | null) ?? null}, ${(data.originalProjectName as string | null) ?? ''}
            ) returning id::bigint as id
          `)) as unknown as [{ id: string | number }];
      revision = Number(inserted[0].id);
    }

    const links = (data.links as { kind: string; url: string }[] | undefined) ?? [];
    for (let i = 0; i < links.length; i++) {
      await tx.execute(sql`
            insert into ${lTable} (revision_id, ordinal, kind, url)
            values (${revision}, ${i}, ${links[i].kind}, ${links[i].url})
          `);
    }

    if (kind !== 'review') {
      const skills = (data.skills as string[] | undefined) ?? [];
      if (skills.length) {
        const uniqueSkills = [...new Set(skills)].sort();
        for (const label of uniqueSkills) {
          await tx.execute(sql`insert into public.skills(label) values (${label}) on conflict (label) do nothing`);
        }
        const sTable = sql.raw(`public.${skillsTable(kind)}`);
        const skillsJson = JSON.stringify(skills);
        await tx.execute(sql`
              insert into ${sTable} (revision_id, skill_id, ordinal)
              select ${revision}, s.id, min(ordinal) - 1
              from jsonb_array_elements_text(${skillsJson}::jsonb) with ordinality as items(value, ordinal)
              join public.skills s on s.label = value
              group by s.id
            `);
      }
    }
  } else if (operation === 'publish' && state === 'draft' && revision !== null) {
    const replacements = (payload as Record<string, string>) ?? {};
    const assets = (await tx.execute(sql`
          select thumbnail_id::text as asset from public.project_revisions where ${kind} = 'project' and id = ${revision} and thumbnail_id is not null
          union select pdf_id::text from public.project_revisions where ${kind} = 'project' and id = ${revision} and pdf_id is not null
          union select media_id::text from public.project_revision_images where ${kind} = 'project' and revision_id = ${revision} and media_id is not null
          union select thumbnail_id::text from public.organizer_revisions where ${kind} = 'organizer' and id = ${revision} and thumbnail_id is not null
        `)) as unknown as { asset: string }[];

    for (const { asset } of assets) {
      const targetId = replacements[asset] ?? asset;
      const matched = (await tx.execute(sql`
            select p.id::text as id
            from public.media_assets d
            join public.media_assets p on p.sha256 = d.sha256 and p.mime = d.mime and p.bytes = d.bytes
            where d.id = ${asset}::uuid and d.ready and p.ready and p.bucket = 'cms-public' and p.id = ${targetId}::uuid
          `)) as unknown as { id: string }[];
      if (!matched.length) throw new DatabaseError('P0002');
      const publicAsset = matched[0].id;
      if (kind === 'project') {
        await tx.execute(sql`
              update public.project_revisions set
                thumbnail_id = case when thumbnail_id = ${asset}::uuid then ${publicAsset}::uuid else thumbnail_id end,
                pdf_id = case when pdf_id = ${asset}::uuid then ${publicAsset}::uuid else pdf_id end
              where id = ${revision}
            `);
        await tx.execute(sql`
              update public.project_revision_images set media_id = ${publicAsset}::uuid
              where revision_id = ${revision} and media_id = ${asset}::uuid
            `);
      } else {
        await tx.execute(sql`
              update public.organizer_revisions set thumbnail_id = ${publicAsset}::uuid
              where id = ${revision} and thumbnail_id = ${asset}::uuid
            `);
      }
    }
    await tx.execute(sql`update ${rTable} set state = 'archived' where parent_id = ${parent} and state = 'published'`);
    await tx.execute(sql`update ${rTable} set state = 'published' where id = ${revision}`);
  } else if (operation === 'unpublish' && revision !== null) {
    await tx.execute(sql`update ${rTable} set state = 'archived' where id = ${revision}`);
  } else {
    throw new DatabaseError('22023');
  }

  await recordAudit(tx, actor, operation, `${kind}/${parent}`);
  return { id: parent, revisionId: revision!, editNumber: edit! };
}

export async function writeContentRecord(input: {
  actor: string;
  kind: ContentKind;
  selectedId: number | null;
  expectedRevision: number | null;
  expectedEdit: number | null;
  operation: 'save' | 'publish' | 'unpublish';
  payload: unknown;
}): Promise<{ id: number; revisionId: number; editNumber: number }> {
  return withDbError(() => cmsDb().transaction((tx) => writeContentRecordInTx(tx, input)));
}

export async function softDeleteOrganizer(input: {
  actor: string;
  selectedId: number;
  expectedRevision: number | null;
  expectedEdit: number | null;
}): Promise<{ id: number }> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, input.actor, 'content');
      const locked = await tx.execute(sql`
        select 1 from public.organizers where id = ${input.selectedId} and deleted_at is null for update
      `);
      if (!locked.length) throw new DatabaseError('40001');

      const latest = (await tx.execute(sql`
        select id::bigint as id, edit_number::int as edit_number
        from public.organizer_revisions
        where parent_id = ${input.selectedId}
        order by state, version desc
        limit 1
      `)) as unknown as { id: string | number; edit_number: number }[];
      const row = latest.at(0);
      if (!row || Number(row.id) !== input.expectedRevision || row.edit_number !== input.expectedEdit) {
        throw new DatabaseError('40001');
      }

      await tx.execute(sql`
        update public.organizer_revisions set state = 'archived'
        where parent_id = ${input.selectedId} and state = 'published'
      `);
      await tx.execute(sql`update public.organizers set deleted_at = clock_timestamp() where id = ${input.selectedId}`);
      await recordAudit(tx, input.actor, 'organizer.delete', `organizer/${input.selectedId}`);
      return { id: input.selectedId };
    }),
  );
}
