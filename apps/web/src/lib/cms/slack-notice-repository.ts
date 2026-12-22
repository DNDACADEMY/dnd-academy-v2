import 'server-only';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { cmsDb, withDbError } from './db';
import { DatabaseError } from './db';
import { requireAdmin } from './db-helpers';
import { cohorts, cohortWeekPeriods, standaloneSlackNotices, weeklySlackNotices } from './schema';
import type {
  NoticeDeliveryAction,
  NoticeDeliveryOutcome,
  SlackNotice,
  SlackNoticeTarget,
  StandaloneNotice,
  StandaloneNoticeRequest,
  WeeklyNotice,
  WeeklyNoticeRequest,
  WeeklyPeriod,
  weeklyPeriodsRequest,
} from './slack-notice-contract';

type Notice = WeeklyNotice | StandaloneNotice;
type Draft = Extract<WeeklyNoticeRequest | StandaloneNoticeRequest, { action: 'save' }>;

const weeklySelection = {
  week: weeklySlackNotices.week,
  cohort_id: weeklySlackNotices.cohortId,
  channel_id: weeklySlackNotices.channelId,
  title: weeklySlackNotices.title,
  body: weeklySlackNotices.body,
  revision: weeklySlackNotices.revision,
  state: weeklySlackNotices.state,
  slack_ts: weeklySlackNotices.slackTs,
  sent_at: weeklySlackNotices.sentAt,
  scheduled_at: weeklySlackNotices.scheduledAt,
  slack_scheduled_id: weeklySlackNotices.slackScheduledId,
  delivery_ref: weeklySlackNotices.deliveryRef,
};

const standaloneSelection = {
  id: standaloneSlackNotices.id,
  created_at: standaloneSlackNotices.createdAt,
  cohort_id: standaloneSlackNotices.cohortId,
  channel_id: standaloneSlackNotices.channelId,
  title: standaloneSlackNotices.title,
  body: standaloneSlackNotices.body,
  revision: standaloneSlackNotices.revision,
  state: standaloneSlackNotices.state,
  slack_ts: standaloneSlackNotices.slackTs,
  sent_at: standaloneSlackNotices.sentAt,
  scheduled_at: standaloneSlackNotices.scheduledAt,
  slack_scheduled_id: standaloneSlackNotices.slackScheduledId,
  delivery_ref: standaloneSlackNotices.deliveryRef,
};

const periodSelection = {
  week: cohortWeekPeriods.week,
  starts_on: cohortWeekPeriods.startsOn,
  ends_on: cohortWeekPeriods.endsOn,
};

export async function readWeeklyNoticeWorkspace(selected: number) {
  const db = cmsDb();
  let cohortRows: { id: number; ordinal: number }[];
  try {
    cohortRows = await db
      .select({ id: cohorts.id, ordinal: cohorts.ordinal })
      .from(cohorts)
      .orderBy(desc(cohorts.ordinal));
  } catch {
    return { error: 'cohorts' } as const;
  }
  const cohort = cohortRows.find(({ id }) => id === selected) ?? cohortRows[0];
  try {
    const [notices, periods] = await Promise.all([
      cohort
        ? db
            .select(weeklySelection)
            .from(weeklySlackNotices)
            .where(eq(weeklySlackNotices.cohortId, cohort.id))
            .orderBy(asc(weeklySlackNotices.week))
        : [],
      cohort
        ? db
            .select(periodSelection)
            .from(cohortWeekPeriods)
            .where(eq(cohortWeekPeriods.cohortId, cohort.id))
            .orderBy(asc(cohortWeekPeriods.week))
        : [],
    ]);
    return { cohorts: cohortRows, notices: notices as WeeklyNotice[], periods: periods as WeeklyPeriod[] };
  } catch {
    return { error: 'workspace' } as const;
  }
}

export async function readStandaloneNoticeWorkspace(cohortId: number) {
  const db = cmsDb();
  const [cohortRows, notices] = await withDbError(() =>
    Promise.all([
      db.select({ id: cohorts.id, ordinal: cohorts.ordinal }).from(cohorts).where(eq(cohorts.id, cohortId)).limit(1),
      db
        .select(standaloneSelection)
        .from(standaloneSlackNotices)
        .where(eq(standaloneSlackNotices.cohortId, cohortId))
        .orderBy(desc(standaloneSlackNotices.createdAt), desc(standaloneSlackNotices.id)),
    ]),
  );
  const cohort = cohortRows.at(0);
  return cohort ? { cohort, notices: notices as StandaloneNotice[] } : null;
}

export async function readNoticeForDelivery(target: SlackNoticeTarget) {
  const db = cmsDb();
  const [noticeRows, cohortRows, periodRows] = await withDbError(() =>
    Promise.all([
      'week' in target
        ? db
            .select({
              channel_id: weeklySlackNotices.channelId,
              revision: weeklySlackNotices.revision,
              state: weeklySlackNotices.state,
              scheduled_at: weeklySlackNotices.scheduledAt,
              slack_ts: weeklySlackNotices.slackTs,
            })
            .from(weeklySlackNotices)
            .where(and(eq(weeklySlackNotices.cohortId, target.cohortId), eq(weeklySlackNotices.week, target.week)))
            .limit(1)
        : db
            .select({
              channel_id: standaloneSlackNotices.channelId,
              revision: standaloneSlackNotices.revision,
              state: standaloneSlackNotices.state,
              scheduled_at: standaloneSlackNotices.scheduledAt,
              slack_ts: standaloneSlackNotices.slackTs,
            })
            .from(standaloneSlackNotices)
            .where(
              and(eq(standaloneSlackNotices.cohortId, target.cohortId), eq(standaloneSlackNotices.id, target.noticeId)),
            )
            .limit(1),
      db.select({ ordinal: cohorts.ordinal }).from(cohorts).where(eq(cohorts.id, target.cohortId)).limit(1),
      'week' in target
        ? db
            .select(periodSelection)
            .from(cohortWeekPeriods)
            .where(and(eq(cohortWeekPeriods.cohortId, target.cohortId), eq(cohortWeekPeriods.week, target.week)))
            .limit(1)
        : [],
    ]),
  );
  const notice = noticeRows.at(0);
  const cohort = cohortRows.at(0);
  if (!notice || !cohort) return null;
  return {
    notice: notice as Pick<SlackNotice, 'channel_id' | 'revision' | 'state' | 'scheduled_at' | 'slack_ts'>,
    ordinal: cohort.ordinal,
    period: (periodRows.at(0) as WeeklyPeriod | undefined) ?? undefined,
  };
}

export async function saveNoticeDraft(actor: string, input: Draft): Promise<Notice> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      if ('week' in input) {
        const rows =
          input.revision === 0
            ? await tx
                .insert(weeklySlackNotices)
                .values({
                  cohortId: input.cohortId,
                  week: input.week,
                  channelId: input.channelId,
                  title: input.title,
                  body: input.body,
                })
                .onConflictDoNothing({ target: [weeklySlackNotices.cohortId, weeklySlackNotices.week] })
                .returning(weeklySelection)
            : await tx
                .update(weeklySlackNotices)
                .set({
                  channelId: input.channelId,
                  title: input.title,
                  body: input.body,
                  revision: sql`${weeklySlackNotices.revision} + 1`,
                  state: 'draft',
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(weeklySlackNotices.cohortId, input.cohortId),
                    eq(weeklySlackNotices.week, input.week),
                    eq(weeklySlackNotices.revision, input.revision),
                    sql`${weeklySlackNotices.state} in ('draft', 'failed')`,
                  ),
                )
                .returning(weeklySelection);
        const saved = rows.at(0);
        if (!saved) throw new DatabaseError('40001');
        return saved as WeeklyNotice;
      }

      const rows =
        input.revision === 0
          ? await tx
              .insert(standaloneSlackNotices)
              .values({
                id: input.noticeId,
                cohortId: input.cohortId,
                channelId: input.channelId,
                title: input.title,
                body: input.body,
              })
              .onConflictDoNothing({ target: standaloneSlackNotices.id })
              .returning(standaloneSelection)
          : await tx
              .update(standaloneSlackNotices)
              .set({
                channelId: input.channelId,
                title: input.title,
                body: input.body,
                revision: sql`${standaloneSlackNotices.revision} + 1`,
                state: 'draft',
              })
              .where(
                and(
                  eq(standaloneSlackNotices.id, input.noticeId),
                  eq(standaloneSlackNotices.cohortId, input.cohortId),
                  eq(standaloneSlackNotices.revision, input.revision),
                  sql`${standaloneSlackNotices.state} in ('draft', 'failed')`,
                ),
              )
              .returning(standaloneSelection);
      const saved = rows.at(0);
      if (!saved) throw new DatabaseError('40001');
      return saved as StandaloneNotice;
    }),
  );
}

export async function saveNoticePeriods(
  actor: string,
  input: z.infer<typeof weeklyPeriodsRequest>,
): Promise<WeeklyPeriod[]> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const cohortRows = await tx
        .select({ id: cohorts.id })
        .from(cohorts)
        .where(eq(cohorts.id, input.cohortId))
        .for('update')
        .limit(1);
      if (!cohortRows.length) throw new DatabaseError('23503');

      const current = await tx
        .select(periodSelection)
        .from(cohortWeekPeriods)
        .where(eq(cohortWeekPeriods.cohortId, input.cohortId))
        .orderBy(asc(cohortWeekPeriods.week));
      if (JSON.stringify(current) !== JSON.stringify(input.expected)) throw new DatabaseError('40001');

      if (input.periods.length < 1 || input.periods.length > 53) throw new DatabaseError('22023');
      const sorted = [...input.periods].sort((a, b) => a.week - b.week);
      const startWeek = sorted[0]?.week;
      if (startWeek !== 0 && startWeek !== 1) throw new DatabaseError('22023');
      for (let i = 0; i < sorted.length; i++) {
        const period = sorted[i];
        if (period.week !== startWeek + i || period.starts_on > period.ends_on) throw new DatabaseError('22023');
        if (i > 0 && period.starts_on <= sorted[i - 1].ends_on) throw new DatabaseError('22023');
      }

      await tx.delete(cohortWeekPeriods).where(eq(cohortWeekPeriods.cohortId, input.cohortId));
      await tx.insert(cohortWeekPeriods).values(
        sorted.map((period) => ({
          cohortId: input.cohortId,
          week: period.week,
          startsOn: period.starts_on,
          endsOn: period.ends_on,
        })),
      );
      return sorted;
    }),
  );
}

export async function claimNoticeDelivery(
  target: SlackNoticeTarget,
  actor: string,
  action: NoticeDeliveryAction,
  revision: number,
  channelId: string,
  requestedAt: string | null,
): Promise<Notice> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      if (action === 'schedule') {
        if (!requestedAt) throw new DatabaseError('22023');
        const [{ valid }] = (await tx.execute(sql`
          select (${requestedAt}::timestamptz > now() and ${requestedAt}::timestamptz <= now() + interval '120 days') as valid
        `)) as unknown as [{ valid: boolean }];
        if (!valid) throw new DatabaseError('22023');
      }

      const nextState = action === 'send' ? 'sending' : action === 'schedule' ? 'scheduling' : 'cancelling';
      if ('week' in target) {
        const rows = await tx
          .update(weeklySlackNotices)
          .set({
            state: nextState,
            ...(action === 'schedule' ? { scheduledAt: requestedAt, deliveryRef: sql`gen_random_uuid()` } : {}),
            deliveryCheckedAt: null,
            revision: sql`${weeklySlackNotices.revision} + 1`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(weeklySlackNotices.cohortId, target.cohortId),
              eq(weeklySlackNotices.week, target.week),
              eq(weeklySlackNotices.channelId, channelId),
              eq(weeklySlackNotices.revision, revision),
              action === 'cancel'
                ? sql`${weeklySlackNotices.state} = 'scheduled' and ${weeklySlackNotices.scheduledAt} > now() + interval '5 minutes'`
                : sql`${weeklySlackNotices.state} in ('draft', 'failed')`,
            ),
          )
          .returning(weeklySelection);
        const claimed = rows.at(0);
        if (!claimed) throw new DatabaseError('40001');
        return claimed as WeeklyNotice;
      }

      const rows = await tx
        .update(standaloneSlackNotices)
        .set({
          state: nextState,
          ...(action === 'schedule' ? { scheduledAt: requestedAt, deliveryRef: sql`gen_random_uuid()` } : {}),
          deliveryCheckedAt: null,
          revision: sql`${standaloneSlackNotices.revision} + 1`,
        })
        .where(
          and(
            eq(standaloneSlackNotices.id, target.noticeId),
            eq(standaloneSlackNotices.cohortId, target.cohortId),
            eq(standaloneSlackNotices.channelId, channelId),
            eq(standaloneSlackNotices.revision, revision),
            action === 'cancel'
              ? sql`${standaloneSlackNotices.state} = 'scheduled' and ${standaloneSlackNotices.scheduledAt} > now() + interval '5 minutes'`
              : sql`${standaloneSlackNotices.state} in ('draft', 'failed')`,
          ),
        )
        .returning(standaloneSelection);
      const claimed = rows.at(0);
      if (!claimed) throw new DatabaseError('40001');
      return claimed as StandaloneNotice;
    }),
  );
}

export async function updateSentNoticeContent(
  target: SlackNoticeTarget,
  actor: string,
  revision: number,
  title: string,
  body: string,
): Promise<Notice> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      if ('week' in target) {
        const rows = await tx
          .update(weeklySlackNotices)
          .set({
            title,
            body,
            revision: sql`${weeklySlackNotices.revision} + 1`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(weeklySlackNotices.cohortId, target.cohortId),
              eq(weeklySlackNotices.week, target.week),
              eq(weeklySlackNotices.revision, revision),
              eq(weeklySlackNotices.state, 'sent'),
            ),
          )
          .returning(weeklySelection);
        const updated = rows.at(0);
        if (!updated) throw new DatabaseError('40001');
        return updated as WeeklyNotice;
      }

      const rows = await tx
        .update(standaloneSlackNotices)
        .set({
          title,
          body,
          revision: sql`${standaloneSlackNotices.revision} + 1`,
        })
        .where(
          and(
            eq(standaloneSlackNotices.id, target.noticeId),
            eq(standaloneSlackNotices.cohortId, target.cohortId),
            eq(standaloneSlackNotices.revision, revision),
            eq(standaloneSlackNotices.state, 'sent'),
          ),
        )
        .returning(standaloneSelection);
      const updated = rows.at(0);
      if (!updated) throw new DatabaseError('40001');
      return updated as StandaloneNotice;
    }),
  );
}

export async function claimNoticeResend(
  target: SlackNoticeTarget,
  actor: string,
  revision: number,
  channelId: string,
  title: string,
  body: string,
): Promise<Notice> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      if ('week' in target) {
        const rows = await tx
          .update(weeklySlackNotices)
          .set({
            channelId,
            title,
            body,
            state: 'sending',
            slackTs: null,
            sentAt: null,
            scheduledAt: null,
            slackScheduledId: null,
            deliveryRef: null,
            deliveryCheckedAt: null,
            revision: sql`${weeklySlackNotices.revision} + 1`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(weeklySlackNotices.cohortId, target.cohortId),
              eq(weeklySlackNotices.week, target.week),
              eq(weeklySlackNotices.revision, revision),
              eq(weeklySlackNotices.state, 'sent'),
            ),
          )
          .returning(weeklySelection);
        const claimed = rows.at(0);
        if (!claimed) throw new DatabaseError('40001');
        return claimed as WeeklyNotice;
      }

      const rows = await tx
        .update(standaloneSlackNotices)
        .set({
          channelId,
          title,
          body,
          state: 'sending',
          slackTs: null,
          sentAt: null,
          scheduledAt: null,
          slackScheduledId: null,
          deliveryRef: null,
          deliveryCheckedAt: null,
          revision: sql`${standaloneSlackNotices.revision} + 1`,
        })
        .where(
          and(
            eq(standaloneSlackNotices.id, target.noticeId),
            eq(standaloneSlackNotices.cohortId, target.cohortId),
            eq(standaloneSlackNotices.revision, revision),
            eq(standaloneSlackNotices.state, 'sent'),
          ),
        )
        .returning(standaloneSelection);
      const claimed = rows.at(0);
      if (!claimed) throw new DatabaseError('40001');
      return claimed as StandaloneNotice;
    }),
  );
}

export async function finishNoticeDelivery(
  target: SlackNoticeTarget,
  _action: NoticeDeliveryAction,
  revision: number,
  result: NoticeDeliveryOutcome,
): Promise<Notice> {
  const { outcome, slackId } = result;
  const sqlTable = 'week' in target ? 'public.weekly_slack_notices' : 'public.standalone_slack_notices';
  const whereClause =
    'week' in target
      ? sql`cohort_id = ${target.cohortId} and week = ${target.week}`
      : sql`id = ${target.noticeId}::uuid and cohort_id = ${target.cohortId}`;
  const extraSet = 'week' in target ? sql`, updated_at = now()` : sql``;
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      update ${sql.raw(sqlTable)}
      set
        state = ${outcome},
        slack_ts = case when ${outcome} = 'sent' then ${slackId}::text end,
        sent_at = case when ${outcome} = 'sent' then to_timestamp((${slackId}::text)::double precision) end,
        scheduled_at = case when ${outcome} in ('scheduled', 'unknown') then scheduled_at end,
        slack_scheduled_id = case
          when state = 'scheduling' and ${outcome} = 'scheduled' then ${slackId}::text
          when ${outcome} in ('scheduled', 'unknown') then slack_scheduled_id
        end,
        delivery_ref = case when ${outcome} in ('scheduled', 'unknown') then delivery_ref end,
        revision = revision + 1
        ${extraSet}
      where ${whereClause} and revision = ${revision} and (
        (state = 'sending' and ((${outcome} = 'sent' and ${slackId}::text ~ '^[0-9]{9,12}[.][0-9]{1,6}$')
          or (${outcome} in ('failed', 'unknown') and ${slackId}::text is null)))
        or (state = 'scheduling' and ((${outcome} = 'scheduled' and ${slackId}::text is not null)
          or (${outcome} in ('failed', 'unknown') and ${slackId}::text is null)))
        or (state = 'cancelling' and ${outcome} in ('draft', 'scheduled', 'unknown') and ${slackId}::text is null)
      )
      returning *
    `),
  )) as unknown as Notice[];
  const updated = rows.at(0);
  if (!updated) throw new DatabaseError('40001');
  return updated;
}

export async function claimNoticeReceiptCheck(target: SlackNoticeTarget): Promise<Notice | null> {
  if ('week' in target) {
    const rows = await withDbError(() =>
      cmsDb()
        .update(weeklySlackNotices)
        .set({ deliveryCheckedAt: sql`now()` })
        .where(
          and(
            eq(weeklySlackNotices.cohortId, target.cohortId),
            eq(weeklySlackNotices.week, target.week),
            eq(weeklySlackNotices.state, 'scheduled'),
            sql`${weeklySlackNotices.deliveryRef} is not null and ${weeklySlackNotices.scheduledAt} <= now() and (${weeklySlackNotices.deliveryCheckedAt} is null or ${weeklySlackNotices.deliveryCheckedAt} <= now() - interval '30 seconds')`,
          ),
        )
        .returning(weeklySelection),
    );
    return (rows.at(0) as WeeklyNotice | undefined) ?? null;
  }
  const rows = await withDbError(() =>
    cmsDb()
      .update(standaloneSlackNotices)
      .set({ deliveryCheckedAt: sql`now()` })
      .where(
        and(
          eq(standaloneSlackNotices.id, target.noticeId),
          eq(standaloneSlackNotices.cohortId, target.cohortId),
          eq(standaloneSlackNotices.state, 'scheduled'),
          sql`${standaloneSlackNotices.deliveryRef} is not null and ${standaloneSlackNotices.scheduledAt} <= now() and (${standaloneSlackNotices.deliveryCheckedAt} is null or ${standaloneSlackNotices.deliveryCheckedAt} <= now() - interval '30 seconds')`,
        ),
      )
      .returning(standaloneSelection),
  );
  return (rows.at(0) as StandaloneNotice | undefined) ?? null;
}

export async function listDueNoticeReceipts(limit: number): Promise<SlackNoticeTarget[]> {
  const clamped = Math.max(0, Math.min(Math.trunc(limit || 0), 10));
  const rows = (await withDbError(() =>
    cmsDb().execute(sql`
      select candidate.cohort_id::int as cohort_id, candidate.week, candidate.notice_id::text as notice_id
      from (
        select n.cohort_id, n.week, null::uuid as notice_id, n.scheduled_at, n.delivery_checked_at
        from public.weekly_slack_notices n
        where n.state = 'scheduled' and n.delivery_ref is not null
          and n.scheduled_at between now() - interval '24 hours' and now()
        union all
        select n.cohort_id, null::smallint, n.id, n.scheduled_at, n.delivery_checked_at
        from public.standalone_slack_notices n
        where n.state = 'scheduled' and n.delivery_ref is not null
          and n.scheduled_at between now() - interval '24 hours' and now()
      ) candidate
      where candidate.delivery_checked_at is null
        or candidate.delivery_checked_at <= now() - interval '60 seconds'
      order by candidate.delivery_checked_at nulls first, candidate.scheduled_at,
               candidate.cohort_id, candidate.week, candidate.notice_id
      limit ${clamped}
    `),
  )) as unknown as { cohort_id: number; week: number | null; notice_id: string | null }[];
  return rows.flatMap(({ cohort_id: cohortId, week, notice_id: noticeId }): SlackNoticeTarget[] =>
    week !== null ? [{ cohortId, week }] : noticeId ? [{ cohortId, noticeId }] : [],
  );
}

export async function recordNoticeReceipt(
  target: SlackNoticeTarget,
  revision: number,
  ref: string,
  ts: string,
): Promise<Notice | null> {
  if (!/^[0-9]{9,12}\.[0-9]{1,6}$/.test(ts)) throw new DatabaseError('22023');
  if ('week' in target) {
    const rows = await withDbError(() =>
      cmsDb()
        .update(weeklySlackNotices)
        .set({
          state: 'sent',
          slackTs: ts,
          sentAt: sql`to_timestamp(${ts}::double precision)`,
          scheduledAt: null,
          slackScheduledId: null,
          revision: sql`${weeklySlackNotices.revision} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(weeklySlackNotices.cohortId, target.cohortId),
            eq(weeklySlackNotices.week, target.week),
            eq(weeklySlackNotices.state, 'scheduled'),
            eq(weeklySlackNotices.revision, revision),
            eq(weeklySlackNotices.deliveryRef, ref),
            sql`to_timestamp(${ts}::double precision) between ${weeklySlackNotices.scheduledAt} and least(${weeklySlackNotices.scheduledAt} + interval '30 minutes', now())`,
          ),
        )
        .returning(weeklySelection),
    );
    return (rows.at(0) as WeeklyNotice | undefined) ?? null;
  }
  const rows = await withDbError(() =>
    cmsDb()
      .update(standaloneSlackNotices)
      .set({
        state: 'sent',
        slackTs: ts,
        sentAt: sql`to_timestamp(${ts}::double precision)`,
        scheduledAt: null,
        slackScheduledId: null,
        revision: sql`${standaloneSlackNotices.revision} + 1`,
      })
      .where(
        and(
          eq(standaloneSlackNotices.id, target.noticeId),
          eq(standaloneSlackNotices.cohortId, target.cohortId),
          eq(standaloneSlackNotices.state, 'scheduled'),
          eq(standaloneSlackNotices.revision, revision),
          eq(standaloneSlackNotices.deliveryRef, ref),
          sql`to_timestamp(${ts}::double precision) between ${standaloneSlackNotices.scheduledAt} and least(${standaloneSlackNotices.scheduledAt} + interval '30 minutes', now())`,
        ),
      )
      .returning(standaloneSelection),
  );
  return (rows.at(0) as StandaloneNotice | undefined) ?? null;
}

export async function readSentNotice(target: SlackNoticeTarget): Promise<Notice | null> {
  if ('week' in target) {
    const rows = await withDbError(() =>
      cmsDb()
        .select(weeklySelection)
        .from(weeklySlackNotices)
        .where(
          and(
            eq(weeklySlackNotices.cohortId, target.cohortId),
            eq(weeklySlackNotices.week, target.week),
            eq(weeklySlackNotices.state, 'sent'),
          ),
        )
        .limit(1),
    );
    return (rows.at(0) as WeeklyNotice | undefined) ?? null;
  }
  const rows = await withDbError(() =>
    cmsDb()
      .select(standaloneSelection)
      .from(standaloneSlackNotices)
      .where(
        and(
          eq(standaloneSlackNotices.id, target.noticeId),
          eq(standaloneSlackNotices.cohortId, target.cohortId),
          eq(standaloneSlackNotices.state, 'sent'),
        ),
      )
      .limit(1),
  );
  return (rows.at(0) as StandaloneNotice | undefined) ?? null;
}
