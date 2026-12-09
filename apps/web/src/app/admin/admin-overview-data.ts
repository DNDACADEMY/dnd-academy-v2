import 'server-only';
import {
  readAdminOverviewHomeState,
  readAdminOverviewNextEvent,
  readAdminOverviewPublishedProjectCount,
  readAdminOverviewSlackSummary,
  readAdminOverviewWeeklyNotice,
} from '@/lib/cms/admin-workspace';
import { readApplicationCountDailyHistory, readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { readCohortRecruitment } from '@/lib/cms/recruitment';

import type { AdminCohort } from './admin-route';
import { kstDay } from './application-count-summary';

async function available<T>(request: PromiseLike<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch {
    return undefined;
  }
}

export async function readAdminOverview({
  cohort,
  activeCohort,
  admissionsActor,
  hasContent,
  now,
}: {
  cohort?: AdminCohort;
  activeCohort?: AdminCohort;
  admissionsActor?: string;
  hasContent: boolean;
  now: number;
}) {
  const today = kstDay.format(now);
  const nowIso = new Date(now).toISOString();
  const selectedRecruitment = admissionsActor && cohort ? available(readCohortRecruitment(cohort.id)) : null;
  const liveRecruitment =
    admissionsActor && activeCohort
      ? activeCohort.id === cohort?.id
        ? selectedRecruitment
        : available(readCohortRecruitment(activeCohort.id))
      : null;
  const admissions =
    admissionsActor && cohort
      ? Promise.all([
          available(readApplicationCounts(admissionsActor, cohort.ordinal)),
          available(readApplicationCountDailyHistory(admissionsActor, cohort.ordinal, today)),
          available(readAdminOverviewNextEvent(cohort.id, nowIso)),
          selectedRecruitment,
          liveRecruitment,
          activeCohort?.id === cohort.id ? available(readAdminOverviewSlackSummary()) : null,
        ]).then(([counts, daily, nextEvent, recruitment, live, slackSummary]) => ({
          counts,
          daily,
          nextEvent,
          recruitment,
          live,
          slackSummary,
        }))
      : null;
  const content = hasContent
    ? Promise.all([
        cohort ? available(readAdminOverviewWeeklyNotice(cohort.id, today)) : null,
        cohort && !admissionsActor ? available(readAdminOverviewPublishedProjectCount(cohort.id)) : null,
        !admissions ? available(readAdminOverviewHomeState()) : null,
      ]).then(([weekly, projects, home]) => ({ weekly, projects, home }))
    : null;
  const [admissionsData, contentData] = await Promise.all([admissions, content]);
  return { admissions: admissionsData, content: contentData, today, now };
}

export type AdminOverviewData = Awaited<ReturnType<typeof readAdminOverview>>;
