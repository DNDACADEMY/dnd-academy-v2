import 'server-only';
import { readApplicationCountDailyHistory, readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { readCohortRecruitment } from '@/lib/cms/recruitment';
import { database } from '@/lib/cms/supabase';
import type { WeeklyPeriod } from '@/lib/cms/weekly-slack-notices-contract';

import type { AdminCohort } from './admin-route';
import { kstDay } from './application-count-summary';
import type { ReceiptCandidate } from './use-weekly-notice-receipt';

async function available<T>(request: PromiseLike<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch {
    return undefined;
  }
}

async function readRow<T>(request: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

async function noticeForToday(cohortId: number, today: string) {
  const db = database();
  const period = await readRow<Pick<WeeklyPeriod, 'week'> | null>(
    db
      .from('cohort_week_periods')
      .select('week')
      .eq('cohort_id', cohortId)
      .lte('starts_on', today)
      .gte('ends_on', today)
      .maybeSingle(),
  );
  if (!period) return null;
  const notice = await readRow<ReceiptCandidate | null>(
    db
      .from('weekly_slack_notices')
      .select('state,scheduled_at,delivery_ref,cohort_id,week,revision')
      .eq('cohort_id', cohortId)
      .eq('week', period.week)
      .maybeSingle(),
  );
  return { week: period.week, notice };
}

async function publishedProjectCount(cohortId: number) {
  const { count, error } = await database()
    .from('project_revisions')
    .select('parent_id', { count: 'exact', head: true })
    .eq('state', 'published')
    .eq('cohort_id', cohortId);
  if (error || count === null) throw error ?? new Error('Missing project count');
  return count;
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
  const db = database();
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
          available(
            readRow(
              db
                .from('admission_events')
                .select('id,name,starts_at,ready')
                .eq('cohort_id', cohort.id)
                .gte('starts_at', new Date(now).toISOString())
                .order('starts_at')
                .order('id')
                .limit(1)
                .maybeSingle(),
            ),
          ),
          selectedRecruitment,
          liveRecruitment,
          activeCohort?.id === cohort.id
            ? available(
                readRow(
                  db.from('slack_admissions_settings').select('enabled,send_at').eq('rule', 'summary').maybeSingle(),
                ),
              )
            : null,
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
        cohort ? available(noticeForToday(cohort.id, today)) : null,
        cohort && !admissionsActor ? available(publishedProjectCount(cohort.id)) : null,
        !admissions
          ? available(
              readRow(db.from('home_state').select('draft_id,published_id').eq('singleton', true).maybeSingle()),
            )
          : null,
      ]).then(([weekly, projects, home]) => ({ weekly, projects, home }))
    : null;
  const [admissionsData, contentData] = await Promise.all([admissions, content]);
  return { admissions: admissionsData, content: contentData, today, now };
}

export type AdminOverviewData = Awaited<ReturnType<typeof readAdminOverview>>;
