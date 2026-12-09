import 'server-only';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { ApplicationCountHistoryRow, ApplicationCounts, CountResult } from './application-count-contract';
import type { collectApplicationCounts } from './application-counts';
import { cmsDb, withDbError } from './db';
import { requireAdmin } from './db-helpers';
import { admissionApplicationCountSnapshots, cohorts, recruitmentControls } from './schema';

type Snapshot = {
  hourAt: string;
  origin: NonNullable<ApplicationCounts['origin']>;
  designer: Exclude<CountResult, string> | null;
  developer: (NonNullable<ApplicationCounts['development']> & { readAt: string }) | null;
};

type SnapshotInput = NonNullable<Awaited<ReturnType<typeof collectApplicationCounts>>>;

function buildPositions(row: {
  backendCount: number | null;
  frontendCount: number | null;
  androidCount: number | null;
  iosCount: number | null;
  reactNativeCount: number | null;
  flutterCount: number | null;
}) {
  const positions: Record<string, number> = {};
  if (row.backendCount !== null) positions.backend = row.backendCount;
  if (row.frontendCount !== null) positions.frontend = row.frontendCount;
  if (row.androidCount !== null) positions.android = row.androidCount;
  if (row.iosCount !== null) positions.ios = row.iosCount;
  if (row.reactNativeCount !== null) positions.reactNative = row.reactNativeCount;
  if (row.flutterCount !== null) positions.flutter = row.flutterCount;
  return positions;
}

export async function readApplicationCountSnapshotTarget(
  selectedHour: string,
): Promise<{ cohortId: number; ordinal: number; version: number } | null> {
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select c.id::int as "cohortId", c.ordinal::int as ordinal, r.version::int as version
      from public.recruitment_controls r
      join public.cohorts c on c.id = r.cohort_id
      where r.singleton
        and ${selectedHour}::timestamptz = date_trunc('hour', statement_timestamp(), 'UTC')
        and ${selectedHour}::timestamptz between r.starts_at and r.ends_at
        and not exists (
          select 1 from public.admission_application_count_snapshots s
          where s.cohort_id = c.id and s.hour_at = ${selectedHour}::timestamptz
        )
      limit 1
    `),
  )) as unknown as { cohortId: number; ordinal: number; version: number }[];
  return rows.at(0) ?? null;
}

export async function saveApplicationCountSnapshot(input: {
  selectedHour: string;
  selectedCohort: number;
  expectedVersion: number;
  snapshot: SnapshotInput;
}): Promise<boolean> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const valid = await tx
        .select({ singleton: recruitmentControls.singleton })
        .from(recruitmentControls)
        .where(
          and(
            eq(recruitmentControls.singleton, true),
            eq(recruitmentControls.cohortId, input.selectedCohort),
            eq(recruitmentControls.version, input.expectedVersion),
            sql`${input.selectedHour}::timestamptz between ${recruitmentControls.startsAt} and ${recruitmentControls.endsAt}`,
            sql`${input.selectedHour}::timestamptz = date_trunc('hour', statement_timestamp(), 'UTC')`,
          ),
        )
        .for('share');
      if (!valid.length) return false;

      const inserted = await tx
        .insert(admissionApplicationCountSnapshots)
        .values({
          cohortId: input.selectedCohort,
          hourAt: input.selectedHour,
          designerCount: input.snapshot.designer?.count ?? null,
          designerReadAt: input.snapshot.designer?.readAt ?? null,
          developerReadAt: input.snapshot.developer?.readAt ?? null,
          backendCount: input.snapshot.developer?.positions.backend ?? null,
          frontendCount: input.snapshot.developer?.positions.frontend ?? null,
          androidCount: input.snapshot.developer?.positions.android ?? null,
          iosCount: input.snapshot.developer?.positions.ios ?? null,
          reactNativeCount: input.snapshot.developer?.positions.reactNative ?? null,
          flutterCount: input.snapshot.developer?.positions.flutter ?? null,
          unclassifiedCount: input.snapshot.developer?.unclassified ?? null,
        })
        .onConflictDoNothing({
          target: [admissionApplicationCountSnapshots.cohortId, admissionApplicationCountSnapshots.hourAt],
        })
        .returning({ hourAt: admissionApplicationCountSnapshots.hourAt });
      return inserted.length > 0;
    }),
  );
}

export async function readApplicationCounts(actor: string, ordinal: number): Promise<ApplicationCounts> {
  const snapshot = await withDbError(() =>
    cmsDb().transaction(async (tx): Promise<Snapshot | null> => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          hourAt: admissionApplicationCountSnapshots.hourAt,
          origin: admissionApplicationCountSnapshots.origin,
          designerCount: admissionApplicationCountSnapshots.designerCount,
          designerReadAt: admissionApplicationCountSnapshots.designerReadAt,
          developerReadAt: admissionApplicationCountSnapshots.developerReadAt,
          backendCount: admissionApplicationCountSnapshots.backendCount,
          frontendCount: admissionApplicationCountSnapshots.frontendCount,
          androidCount: admissionApplicationCountSnapshots.androidCount,
          iosCount: admissionApplicationCountSnapshots.iosCount,
          reactNativeCount: admissionApplicationCountSnapshots.reactNativeCount,
          flutterCount: admissionApplicationCountSnapshots.flutterCount,
          unclassifiedCount: admissionApplicationCountSnapshots.unclassifiedCount,
        })
        .from(cohorts)
        .innerJoin(admissionApplicationCountSnapshots, eq(admissionApplicationCountSnapshots.cohortId, cohorts.id))
        .where(eq(cohorts.ordinal, ordinal))
        .orderBy(desc(admissionApplicationCountSnapshots.hourAt))
        .limit(1);
      const row = rows.at(0);
      if (!row) return null;
      return {
        hourAt: row.hourAt,
        origin: row.origin as Snapshot['origin'],
        designer:
          row.designerReadAt !== null && row.designerCount !== null
            ? { count: row.designerCount, readAt: row.designerReadAt }
            : null,
        developer:
          row.developerReadAt !== null && row.unclassifiedCount !== null
            ? {
                readAt: row.developerReadAt,
                unclassified: row.unclassifiedCount,
                positions: buildPositions(row),
              }
            : null,
      };
    }),
  );
  if (!snapshot) {
    return { hourAt: null, tracks: { designer: 'unconfigured', backend: 'unconfigured', frontend: 'unconfigured' } };
  }
  const { hourAt, origin, designer, developer } = snapshot;
  const frontendCounts = Object.entries(developer?.positions ?? {}).filter(([role]) => role !== 'backend');
  const pending = developer ? 'unconfigured' : 'unavailable';
  return {
    hourAt,
    origin,
    tracks: {
      designer: designer ?? 'unavailable',
      backend:
        developer?.positions.backend === undefined
          ? pending
          : { count: developer.positions.backend, readAt: developer.readAt },
      frontend:
        developer && frontendCounts.length
          ? { count: frontendCounts.reduce((sum, [, count]) => sum + count, 0), readAt: developer.readAt }
          : pending,
    },
    development: developer ? { positions: developer.positions, unclassified: developer.unclassified } : undefined,
  };
}

export async function readApplicationCountHistory(
  actor: string,
  ordinal: number,
  day: string,
): Promise<ApplicationCountHistoryRow[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = await tx
        .select({
          hourAt: admissionApplicationCountSnapshots.hourAt,
          origin: admissionApplicationCountSnapshots.origin,
          designerCount: admissionApplicationCountSnapshots.designerCount,
          backendCount: admissionApplicationCountSnapshots.backendCount,
          frontendCount: admissionApplicationCountSnapshots.frontendCount,
          androidCount: admissionApplicationCountSnapshots.androidCount,
          iosCount: admissionApplicationCountSnapshots.iosCount,
          reactNativeCount: admissionApplicationCountSnapshots.reactNativeCount,
          flutterCount: admissionApplicationCountSnapshots.flutterCount,
          unclassifiedCount: admissionApplicationCountSnapshots.unclassifiedCount,
        })
        .from(cohorts)
        .innerJoin(admissionApplicationCountSnapshots, eq(admissionApplicationCountSnapshots.cohortId, cohorts.id))
        .where(
          and(
            eq(cohorts.ordinal, ordinal),
            sql`${admissionApplicationCountSnapshots.hourAt} >= (${day}::date::timestamp at time zone 'Asia/Seoul')`,
            sql`${admissionApplicationCountSnapshots.hourAt} < ((${day}::date + 1)::timestamp at time zone 'Asia/Seoul')`,
          ),
        )
        .orderBy(desc(admissionApplicationCountSnapshots.hourAt));
      return rows.map((row) => ({
        hourAt: row.hourAt,
        origin: row.origin as ApplicationCountHistoryRow['origin'],
        designer: row.designerCount,
        positions: buildPositions(row),
        unclassified: row.unclassifiedCount,
      }));
    }),
  );
}

export async function readApplicationCountDailyHistory(
  actor: string,
  ordinal: number,
  through: string,
): Promise<ApplicationCountHistoryRow[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'admissions');
      const rows = (await tx.execute(sql`
        select
          s.hour_at as "hourAt",
          s.origin,
          s.designer_count as designer,
          jsonb_strip_nulls(jsonb_build_object(
            'backend', s.backend_count,
            'frontend', s.frontend_count,
            'android', s.android_count,
            'ios', s.ios_count,
            'reactNative', s.react_native_count,
            'flutter', s.flutter_count
          )) as positions,
          s.unclassified_count as unclassified
        from (
          select distinct on (local_day)
            snapshots.hour_at, snapshots.origin, snapshots.designer_count,
            snapshots.backend_count, snapshots.frontend_count, snapshots.android_count, snapshots.ios_count,
            snapshots.react_native_count, snapshots.flutter_count, snapshots.unclassified_count,
            (snapshots.hour_at at time zone 'Asia/Seoul')::date as local_day
          from public.cohorts c
          join public.admission_application_count_snapshots snapshots on snapshots.cohort_id = c.id
          where c.ordinal = ${ordinal}
            and snapshots.hour_at >= ((${through}::date - 30)::timestamp at time zone 'Asia/Seoul')
            and snapshots.hour_at < ((${through}::date + 1)::timestamp at time zone 'Asia/Seoul')
          order by local_day, snapshots.hour_at desc
        ) s
        order by s.hour_at desc
      `)) as unknown as ApplicationCountHistoryRow[];
      return rows;
    }),
  );
}
