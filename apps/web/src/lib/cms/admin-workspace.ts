import 'server-only';
import { and, asc, count, desc, eq, gte, lte } from 'drizzle-orm';

import { cmsDb } from './db';
import {
  admissionEvents,
  cohorts,
  cohortWeekPeriods,
  homeState,
  projectRevisions,
  recruitmentControls,
  slackAdmissionsSettings,
  weeklySlackNotices,
} from './schema';
import type { WeeklyNotice } from './slack-notice-contract';

export type OverviewWeeklyNoticeCandidate = Pick<
  WeeklyNotice,
  'state' | 'scheduled_at' | 'delivery_ref' | 'cohort_id' | 'week' | 'revision'
>;

export async function readAdminCohortContext(eventId?: number) {
  const db = cmsDb();
  const [cohortRows, activeRows, eventRows] = await Promise.all([
    db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).orderBy(desc(cohorts.ordinal)),
    db
      .select({ cohortId: recruitmentControls.cohortId })
      .from(recruitmentControls)
      .where(eq(recruitmentControls.singleton, true))
      .limit(1),
    eventId === undefined
      ? null
      : db
          .select({ cohortId: admissionEvents.cohortId })
          .from(admissionEvents)
          .where(eq(admissionEvents.id, eventId))
          .limit(1),
  ]);
  return {
    cohorts: cohortRows,
    activeCohortId: activeRows[0]?.cohortId ?? null,
    eventCohortId: eventRows?.[0]?.cohortId ?? null,
  };
}

export async function readCohortScheduleSummary(cohortId: number, includeRecruitmentDates: boolean) {
  const db = cmsDb();
  const [periods, recruitmentRows] = await Promise.all([
    db
      .select({
        week: cohortWeekPeriods.week,
        starts_on: cohortWeekPeriods.startsOn,
        ends_on: cohortWeekPeriods.endsOn,
      })
      .from(cohortWeekPeriods)
      .where(eq(cohortWeekPeriods.cohortId, cohortId))
      .orderBy(asc(cohortWeekPeriods.week)),
    includeRecruitmentDates
      ? db
          .select({ starts_at: recruitmentControls.startsAt, ends_at: recruitmentControls.endsAt })
          .from(recruitmentControls)
          .where(eq(recruitmentControls.cohortId, cohortId))
          .limit(1)
      : null,
  ]);
  return {
    periods,
    recruitmentDates: recruitmentRows?.[0] ?? null,
  };
}

export async function readAdminOverviewNextEvent(cohortId: number, nowIso: string) {
  const rows = await cmsDb()
    .select({
      id: admissionEvents.id,
      name: admissionEvents.name,
      starts_at: admissionEvents.startsAt,
      ready: admissionEvents.ready,
    })
    .from(admissionEvents)
    .where(and(eq(admissionEvents.cohortId, cohortId), gte(admissionEvents.startsAt, nowIso)))
    .orderBy(asc(admissionEvents.startsAt), asc(admissionEvents.id))
    .limit(1);
  return rows.at(0) ?? null;
}

export async function readAdminOverviewSlackSummary() {
  const rows = await cmsDb()
    .select({ enabled: slackAdmissionsSettings.enabled, send_at: slackAdmissionsSettings.sendAt })
    .from(slackAdmissionsSettings)
    .where(eq(slackAdmissionsSettings.rule, 'summary'))
    .limit(1);
  return rows.at(0) ?? null;
}

export async function readAdminOverviewWeeklyNotice(cohortId: number, today: string) {
  const [row] = await cmsDb()
    .select({
      week: cohortWeekPeriods.week,
      state: weeklySlackNotices.state,
      scheduled_at: weeklySlackNotices.scheduledAt,
      delivery_ref: weeklySlackNotices.deliveryRef,
      cohort_id: weeklySlackNotices.cohortId,
      notice_week: weeklySlackNotices.week,
      revision: weeklySlackNotices.revision,
    })
    .from(cohortWeekPeriods)
    .leftJoin(
      weeklySlackNotices,
      and(
        eq(weeklySlackNotices.cohortId, cohortWeekPeriods.cohortId),
        eq(weeklySlackNotices.week, cohortWeekPeriods.week),
      ),
    )
    .where(
      and(
        eq(cohortWeekPeriods.cohortId, cohortId),
        lte(cohortWeekPeriods.startsOn, today),
        gte(cohortWeekPeriods.endsOn, today),
      ),
    )
    .limit(1);

  if (!row) return null;
  const notice: OverviewWeeklyNoticeCandidate | null =
    row.notice_week !== null && row.state !== null && row.cohort_id !== null && row.revision !== null
      ? {
          state: row.state as WeeklyNotice['state'],
          scheduled_at: row.scheduled_at,
          delivery_ref: row.delivery_ref,
          cohort_id: row.cohort_id,
          week: row.notice_week,
          revision: row.revision,
        }
      : null;
  return { week: row.week, notice };
}

export async function readAdminOverviewPublishedProjectCount(cohortId: number) {
  const [row] = await cmsDb()
    .select({ total: count(projectRevisions.parentId) })
    .from(projectRevisions)
    .where(and(eq(projectRevisions.state, 'published'), eq(projectRevisions.cohortId, cohortId)));
  return Number(row?.total ?? 0);
}

export async function readAdminOverviewHomeState() {
  const rows = await cmsDb()
    .select({ draft_id: homeState.draftId, published_id: homeState.publishedId })
    .from(homeState)
    .where(eq(homeState.singleton, true))
    .limit(1);
  return rows.at(0) ?? null;
}
