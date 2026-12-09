import 'server-only';
import { and, asc, eq, isNotNull, or } from 'drizzle-orm';

import { getProjectCards } from '@/lib/apis/project';

import { cmsDb, type CmsExecutor, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import type { HomeInput, HomeWorkspace } from './home-contract';
import { mediaAssets, previewMedia, publicBucket, publicMedia } from './media-assets';
import { homeFaqs, homeFeaturedProjects, homeRevisions, homeSponsors, homeState, mediaAssetsTable } from './schema';
import { DatabaseError } from './supabase';

async function loadHomeRevision(
  executor: CmsExecutor,
  revisionId: number,
  publishedOnly = false,
): Promise<HomeInput | null> {
  const revRows = await executor.select().from(homeRevisions).where(eq(homeRevisions.id, revisionId)).limit(1);
  const rev = revRows.at(0);
  if (!rev) return null;

  const [faqs, sponsors, projects] = await Promise.all([
    executor
      .select({ question: homeFaqs.question, answer: homeFaqs.answer, visible: homeFaqs.visible })
      .from(homeFaqs)
      .where(
        publishedOnly
          ? and(eq(homeFaqs.revisionId, revisionId), eq(homeFaqs.visible, true))
          : eq(homeFaqs.revisionId, revisionId),
      )
      .orderBy(asc(homeFaqs.ordinal)),
    publishedOnly
      ? executor
          .select({
            name: homeSponsors.name,
            url: homeSponsors.url,
            logoPath: homeSponsors.logoPath,
            mediaId: homeSponsors.mediaId,
            visible: homeSponsors.visible,
          })
          .from(homeSponsors)
          .leftJoin(
            mediaAssetsTable,
            and(
              eq(mediaAssetsTable.id, homeSponsors.mediaId),
              eq(mediaAssetsTable.bucket, publicBucket),
              eq(mediaAssetsTable.ready, true),
              eq(mediaAssetsTable.mime, 'image/webp'),
            ),
          )
          .where(
            and(
              eq(homeSponsors.revisionId, revisionId),
              eq(homeSponsors.visible, true),
              or(isNotNull(homeSponsors.logoPath), isNotNull(mediaAssetsTable.id)),
            ),
          )
          .orderBy(asc(homeSponsors.ordinal))
      : executor
          .select({
            name: homeSponsors.name,
            url: homeSponsors.url,
            logoPath: homeSponsors.logoPath,
            mediaId: homeSponsors.mediaId,
            visible: homeSponsors.visible,
          })
          .from(homeSponsors)
          .where(eq(homeSponsors.revisionId, revisionId))
          .orderBy(asc(homeSponsors.ordinal)),
    executor
      .select({ projectId: homeFeaturedProjects.projectId })
      .from(homeFeaturedProjects)
      .where(eq(homeFeaturedProjects.revisionId, revisionId))
      .orderBy(asc(homeFeaturedProjects.ordinal)),
  ]);

  return {
    stats: {
      cumulativeApplicants: rev.cumulativeApplicants,
      totalParticipants: rev.totalParticipants,
      totalProjects: rev.totalProjects,
      dropouts: rev.dropouts,
      dropoutCohort: rev.dropoutCohort,
      asOf: rev.asOf,
    },
    sponsorInfo: {
      description: rev.sponsorDescription,
      contactUrl: rev.sponsorContactUrl,
    },
    automaticProjects: rev.automaticProjects,
    faqs,
    sponsors,
    projectIds: projects.map(({ projectId }) => projectId),
  };
}

async function insertHomeRevision(executor: CmsExecutor, data: HomeInput, actor: string | null): Promise<number> {
  const [{ id }] = await executor
    .insert(homeRevisions)
    .values({
      editor: actor,
      cumulativeApplicants: data.stats.cumulativeApplicants,
      totalParticipants: data.stats.totalParticipants,
      totalProjects: data.stats.totalProjects,
      dropouts: data.stats.dropouts,
      dropoutCohort: data.stats.dropoutCohort,
      asOf: data.stats.asOf,
      sponsorDescription: data.sponsorInfo.description,
      sponsorContactUrl: data.sponsorInfo.contactUrl,
      automaticProjects: data.automaticProjects,
    })
    .returning({ id: homeRevisions.id });

  if (data.faqs.length) {
    await executor.insert(homeFaqs).values(
      data.faqs.map((faq, index) => ({
        revisionId: id,
        ordinal: index + 1,
        question: faq.question,
        answer: faq.answer,
        visible: faq.visible,
      })),
    );
  }
  if (data.sponsors.length) {
    await executor.insert(homeSponsors).values(
      data.sponsors.map((sponsor, index) => ({
        revisionId: id,
        ordinal: index + 1,
        name: sponsor.name,
        url: sponsor.url,
        logoPath: sponsor.logoPath,
        mediaId: sponsor.mediaId,
        visible: sponsor.visible,
      })),
    );
  }
  if (data.projectIds.length) {
    await executor.insert(homeFeaturedProjects).values(
      data.projectIds.map((projectId, index) => ({
        revisionId: id,
        ordinal: index + 1,
        projectId,
      })),
    );
  }
  return id;
}

export async function publishedHome(): Promise<HomeInput | null> {
  return withDbError(async () => {
    const db = cmsDb();
    const stateRows = await db
      .select({ publishedId: homeState.publishedId })
      .from(homeState)
      .where(eq(homeState.singleton, true))
      .limit(1);
    const state = stateRows.at(0);
    return state ? loadHomeRevision(db, state.publishedId, true) : null;
  });
}

export async function editableHome(actor: string): Promise<HomeWorkspace | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const stateRows = await tx
        .select({ draftId: homeState.draftId, publishedId: homeState.publishedId })
        .from(homeState)
        .where(eq(homeState.singleton, true))
        .limit(1);
      const state = stateRows.at(0);
      if (!state) return null;
      const input = await loadHomeRevision(tx, state.draftId);
      if (!input) return null;
      return { revisionId: state.draftId, publishedId: state.publishedId, input };
    }),
  );
}

export async function writeHome(
  actor: string,
  expectedRevision: number,
  operation: 'save' | 'publish',
  input: HomeInput | Record<string, string>,
): Promise<HomeWorkspace> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const stateRows = await tx
        .select({ draftId: homeState.draftId, publishedId: homeState.publishedId })
        .from(homeState)
        .where(eq(homeState.singleton, true))
        .for('update')
        .limit(1);
      const active = stateRows.at(0);
      if (!active) throw new DatabaseError('P0002');
      if (active.draftId !== expectedRevision) throw new DatabaseError('40001');

      let revision: number;
      if (operation === 'save') {
        revision = await insertHomeRevision(tx, input as HomeInput, actor);
        await tx.update(homeState).set({ draftId: revision }).where(eq(homeState.singleton, true));
        await recordAudit(tx, actor, 'home.save', `home/${active.draftId}->${revision}`);
      } else {
        const replacements = input as Record<string, string>;
        const draft = await loadHomeRevision(tx, active.draftId);
        if (!draft) throw new DatabaseError('P0002');
        const visibleSources = await tx
          .selectDistinct({
            id: mediaAssetsTable.id,
            ready: mediaAssetsTable.ready,
            mime: mediaAssetsTable.mime,
            sha256: mediaAssetsTable.sha256,
            bytes: mediaAssetsTable.bytes,
          })
          .from(homeSponsors)
          .innerJoin(mediaAssetsTable, eq(mediaAssetsTable.id, homeSponsors.mediaId))
          .where(and(eq(homeSponsors.revisionId, active.draftId), eq(homeSponsors.visible, true)));

        const targets = new Map<string, string>();
        for (const source of visibleSources) {
          const targetId = replacements[source.id] ?? source.id;
          const matched = await tx
            .select({ id: mediaAssetsTable.id })
            .from(mediaAssetsTable)
            .where(
              and(
                eq(mediaAssetsTable.id, targetId),
                eq(mediaAssetsTable.bucket, publicBucket),
                eq(mediaAssetsTable.ready, true),
                eq(mediaAssetsTable.mime, 'image/webp'),
                eq(mediaAssetsTable.sha256, source.sha256),
                eq(mediaAssetsTable.bytes, source.bytes),
              ),
            )
            .limit(1);
          if (!source.ready || source.mime !== 'image/webp' || !matched.length) throw new DatabaseError('23514');
          targets.set(source.id, matched[0].id);
        }

        const publishedInput: HomeInput = {
          ...draft,
          sponsors: draft.sponsors.map((sponsor) =>
            sponsor.visible && sponsor.mediaId
              ? { ...sponsor, mediaId: targets.get(sponsor.mediaId) ?? sponsor.mediaId }
              : sponsor,
          ),
        };
        revision = await insertHomeRevision(tx, publishedInput, actor);
        await tx
          .update(homeState)
          .set({ draftId: revision, publishedId: revision })
          .where(eq(homeState.singleton, true));
        await recordAudit(tx, actor, 'home.publish', `home/${active.publishedId}->${revision}`);
      }

      const savedInput = await loadHomeRevision(tx, revision);
      if (!savedInput) throw new DatabaseError('P0002');
      return {
        revisionId: revision,
        publishedId: operation === 'publish' ? revision : active.publishedId,
        input: savedInput,
      };
    }),
  );
}

export function homeLogoIds(input: HomeInput, visibleOnly = false) {
  return input.sponsors.flatMap(({ visible, mediaId }) => (mediaId && (!visibleOnly || visible) ? [mediaId] : []));
}

export async function homePresentation(input: HomeInput, preview = false) {
  const ids = homeLogoIds(input, true);
  const [projects, logoEntries] = await Promise.all([
    getProjectCards(input.automaticProjects ? undefined : input.projectIds),
    preview
      ? previewMedia(ids).then((items) => items.map(({ id, url }) => [id, url] as const))
      : mediaAssets(ids).then((assets) =>
          [...assets].flatMap(([id, asset]) =>
            asset.bucket === publicBucket && asset.ready ? [[id, publicMedia(asset.object_key)] as const] : [],
          ),
        ),
  ]);
  const logos = new Map(logoEntries);
  return {
    stats: input.stats,
    faqs: input.faqs.filter(({ visible }) => visible),
    sponsors: input.sponsors.flatMap(({ name, url, logoPath, mediaId, visible }) => {
      const logo = logoPath ?? (mediaId ? logos.get(mediaId) : undefined);
      return visible && logo ? [{ name, url, logo }] : [];
    }),
    sponsorInfo: input.sponsorInfo,
    projects,
  };
}

export type HomePresentation = Awaited<ReturnType<typeof homePresentation>>;
