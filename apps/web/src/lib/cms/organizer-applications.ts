import 'server-only';
import { createHash } from 'node:crypto';

import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { and, count, desc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';

import { cmsDb, withDbError } from './db';
import { requireAdmin } from './db-helpers';
import { decryptIdentity, encryptIdentity } from './identity';
import type { OrganizerApplication, OrganizerApplicationDashboard } from './organizer-application-contract';
import { organizerApplicationSnapshot, organizerApplicationSync } from './schema';
import { readSheetColumns, sheetSource } from './sheets';

dayjs.extend(utc);
dayjs.extend(timezone);

const sourceSchema = sheetSource.strict().extend({
  timeZone: z.string().trim().min(1).max(80),
  timestampHeader: z.string().trim().min(1),
  nameHeader: z.string().trim().min(1),
  positionHeader: z.string().trim().min(1),
});

export function organizerApplicationSource() {
  const raw = process.env.DND_ORGANIZER_APPLICATION_SOURCE;
  if (!raw) return null;
  const source = sourceSchema.parse(JSON.parse(raw));
  const key = createHash('sha256').update(JSON.stringify(source)).digest('hex');
  return { ...source, key };
}

type Source = NonNullable<ReturnType<typeof organizerApplicationSource>>;

const sheetEpoch = Date.UTC(1899, 11, 30);
const dayMs = 24 * 60 * 60 * 1000;
const earliestTimestamp = (Date.UTC(2000, 0, 1) - sheetEpoch) / dayMs;
const latestTimestamp = (Date.UTC(2200, 0, 1) - sheetEpoch) / dayMs;

export function parseOrganizerApplicationRows(columns: unknown[][][], timeZone: string): OrganizerApplication[] {
  const [timestamps = [], names = [], positions = []] = columns;
  return Array.from({ length: Math.max(timestamps.length, names.length, positions.length) }).flatMap((_, index) => {
    const timestamp = timestamps[index]?.[0];
    const name = checkedText(names[index]?.[0]);
    const position = checkedText(positions[index]?.[0]);
    if ((timestamp == null || timestamp === '') && !name && !position) return [];
    if (
      typeof timestamp !== 'number' ||
      !Number.isFinite(timestamp) ||
      timestamp < earliestTimestamp ||
      timestamp >= latestTimestamp
    ) {
      throw new Error('Invalid submission timestamp');
    }
    const localTime = new Date(sheetEpoch + Math.round(timestamp * dayMs)).toISOString().slice(0, -1);
    return [{ row: index + 2, submittedAt: dayjs.tz(localTime, timeZone).toISOString(), name, position }];
  });
}

function checkedText(value: unknown) {
  if (value == null || value === '') return null;
  const checked = z.string().trim().normalize().max(160).parse(value);
  return checked || null;
}

async function collect(source: Source) {
  const columns = await readSheetColumns(source, [source.timestampHeader, source.nameHeader, source.positionHeader]);
  return parseOrganizerApplicationRows(columns, source.timeZone).map(({ name, ...row }) => ({
    ...row,
    nameCiphertext: name ? encryptIdentity('organizer-applicant-name', name) : null,
  }));
}

async function saveOrganizerApplicationSnapshot(
  sourceKey: string,
  slot: string,
  observation: Awaited<ReturnType<typeof collect>> | null,
): Promise<boolean> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const [{ matches }] = (await tx.execute(sql`
        select (${slot}::timestamptz is not distinct from date_trunc('hour', statement_timestamp(), 'UTC')) as matches
      `)) as unknown as [{ matches: boolean }];
      if (!matches) return false;

      const updated = await tx.execute(sql`
        insert into public.organizer_application_sync as s (
          source_key, attempted_slot, successful_slot, synced_at
        ) values (
          ${sourceKey},
          ${slot}::timestamptz,
          ${observation !== null ? sql`${slot}::timestamptz` : sql`null`},
          ${observation !== null ? sql`statement_timestamp()` : sql`null`}
        ) on conflict (source_key) do update set
          attempted_slot = excluded.attempted_slot,
          attempted_at = excluded.attempted_at,
          successful_slot = coalesce(excluded.successful_slot, s.successful_slot),
          synced_at = coalesce(excluded.synced_at, s.synced_at)
        where s.attempted_slot <= excluded.attempted_slot
          and (s.successful_slot is null or s.successful_slot < excluded.attempted_slot)
        returning source_key
      `);
      if (!updated.length) return false;
      if (observation === null) return true;

      await tx.delete(organizerApplicationSnapshot).where(eq(organizerApplicationSnapshot.sourceKey, sourceKey));
      if (observation.length) {
        await tx.insert(organizerApplicationSnapshot).values(
          observation.map((row) => ({
            sourceKey,
            sourceRow: row.row,
            submittedAt: row.submittedAt,
            nameCiphertext: row.nameCiphertext,
            position: row.position,
          })),
        );
      }
      return true;
    }),
  );
}

export async function syncOrganizerApplications(source: Source, slot: string) {
  try {
    return (await saveOrganizerApplicationSnapshot(source.key, slot, await collect(source))) ? 'saved' : 'idle';
  } catch {
    await saveOrganizerApplicationSnapshot(source.key, slot, null);
    return 'unavailable';
  }
}

export async function readOrganizerApplications(actor: string, page: number): Promise<OrganizerApplicationDashboard> {
  const source = organizerApplicationSource();
  const snapshot = source
    ? await withDbError(() =>
        cmsDb().transaction(async (tx) => {
          await requireAdmin(tx, actor, 'admissions');
          const syncRows = await tx
            .select({
              attemptedSlot: organizerApplicationSync.attemptedSlot,
              attemptedAt: organizerApplicationSync.attemptedAt,
              successfulSlot: organizerApplicationSync.successfulSlot,
              syncedAt: organizerApplicationSync.syncedAt,
              visibleAfter: organizerApplicationSync.visibleAfter,
            })
            .from(organizerApplicationSync)
            .where(eq(organizerApplicationSync.sourceKey, source.key))
            .limit(1);
          const sync = syncRows.at(0);
          if (!sync) return null;
          const visible = and(
            eq(organizerApplicationSnapshot.sourceKey, source.key),
            gt(organizerApplicationSnapshot.submittedAt, sync.visibleAfter),
          );
          const [totalRows, positions, rows] = await Promise.all([
            tx.select({ total: count() }).from(organizerApplicationSnapshot).where(visible),
            tx
              .select({
                position: organizerApplicationSnapshot.position,
                count: sql<number>`count(*)::int`,
              })
              .from(organizerApplicationSnapshot)
              .where(visible)
              .groupBy(organizerApplicationSnapshot.position)
              .orderBy(sql`count(*) desc`, sql`${organizerApplicationSnapshot.position} asc nulls last`),
            tx
              .select({
                row: organizerApplicationSnapshot.sourceRow,
                submittedAt: organizerApplicationSnapshot.submittedAt,
                nameCiphertext: organizerApplicationSnapshot.nameCiphertext,
                position: organizerApplicationSnapshot.position,
              })
              .from(organizerApplicationSnapshot)
              .where(visible)
              .orderBy(desc(organizerApplicationSnapshot.submittedAt), desc(organizerApplicationSnapshot.sourceRow))
              .limit(50)
              .offset((page - 1) * 50),
          ]);
          return {
            attemptedSlot: sync.attemptedSlot,
            attemptedAt: sync.attemptedAt,
            successfulSlot: sync.successfulSlot,
            syncedAt: sync.syncedAt,
            total: Number(totalRows.at(0)?.total ?? 0),
            positions: positions as unknown as OrganizerApplicationDashboard['positions'],
            rows,
          };
        }),
      )
    : null;
  if (!snapshot) {
    return {
      configured: Boolean(source),
      attemptedSlot: null,
      attemptedAt: null,
      successfulSlot: null,
      syncedAt: null,
      total: 0,
      positions: [],
      rows: [],
    };
  }
  const rows = snapshot.rows.map(({ nameCiphertext, ...row }) => ({
    ...row,
    name: nameCiphertext ? decryptIdentity('organizer-applicant-name', nameCiphertext) : null,
  }));
  return { ...snapshot, configured: true, rows };
}
