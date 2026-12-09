import 'server-only';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { cmsDb, pgErrorCode, withDbError } from './db';
import { recordAudit, requireAdmin } from './db-helpers';
import type { MeetingSettings, MeetingWorkspace } from './regular-meeting-contract';
import { regularMeetings, regularMeetingSettings } from './schema';
import { DatabaseError } from './supabase';

export type MeetingClaim = {
  meeting_date: string;
  state: 'requesting' | 'publishing';
  approver_id: string;
  channel_id: string;
  meeting_time: string;
};

export type MeetingReminderClaim = {
  meeting_date: string;
  meeting_time: string;
  channel_id: string;
  notion_url: string;
};

const settingsSelection = {
  revision: regularMeetingSettings.revision,
  enabled: regularMeetingSettings.enabled,
  approver_id: regularMeetingSettings.approverId,
  channel_id: regularMeetingSettings.channelId,
  next_meeting_date: regularMeetingSettings.nextMeetingDate,
  reminder_channel_id: regularMeetingSettings.reminderChannelId,
};

export async function readRegularMeetings(actor: string): Promise<MeetingWorkspace> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, actor, 'content');
      const [settingsRows, meetingRows] = await Promise.all([
        tx
          .select(settingsSelection)
          .from(regularMeetingSettings)
          .where(eq(regularMeetingSettings.singleton, true))
          .limit(1),
        tx
          .select({
            meeting_date: regularMeetings.meetingDate,
            meeting_time: regularMeetings.meetingTime,
            state: regularMeetings.state,
            notion_url: regularMeetings.notionUrl,
            slack_ts: regularMeetings.slackTs,
            channel_id: regularMeetings.channelId,
            reminder_state: regularMeetings.reminderState,
          })
          .from(regularMeetings)
          .orderBy(desc(regularMeetings.meetingDate))
          .limit(8),
      ]);
      return {
        settings: (settingsRows.at(0) as MeetingSettings | undefined) ?? null,
        meetings: meetingRows as MeetingWorkspace['meetings'],
      };
    }),
  );
}

export async function saveRegularMeetingSettingsIfCurrent(input: {
  actor: string;
  expectedRevision: number;
  enabled: boolean;
  approverId: string;
  channelId: string;
  nextMeetingDate: string | null;
  reminderChannelId: string | null;
}): Promise<MeetingSettings | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await requireAdmin(tx, input.actor, 'content');
      await tx.execute(
        sql`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dnd.regular_meeting_settings', 0))`,
      );
      const current = await tx
        .select({ revision: regularMeetingSettings.revision })
        .from(regularMeetingSettings)
        .where(eq(regularMeetingSettings.singleton, true))
        .for('update')
        .limit(1);
      if ((current.at(0)?.revision ?? 0) !== input.expectedRevision) return null;

      if (input.nextMeetingDate !== null) {
        const [{ valid }] = (await tx.execute(sql`
          with params as (
            select
              (statement_timestamp() at time zone 'Asia/Seoul')::date as today,
              ${input.nextMeetingDate}::date as selected_date
          ),
          calc as (
            select
              today,
              selected_date,
              selected_date - ((extract(isodow from selected_date)::int + 4) % 7 + 1) as request_day
            from params
          )
          select (
            isfinite(selected_date)
            and selected_date > today
            and request_day >= today
            and not exists (
              select 1 from public.regular_meetings
              where meeting_date = selected_date or coalesce(confirmation_date, meeting_date - 1) = request_day
            )
          ) as valid
          from calc
        `)) as unknown as [{ valid: boolean }];
        if (!valid) throw new DatabaseError('22023');
      }

      await tx
        .insert(regularMeetingSettings)
        .values({
          singleton: true,
          enabled: input.enabled,
          approverId: input.approverId,
          channelId: input.channelId,
          nextMeetingDate: input.nextMeetingDate,
          reminderChannelId: input.reminderChannelId,
        })
        .onConflictDoUpdate({
          target: regularMeetingSettings.singleton,
          set: {
            enabled: input.enabled,
            approverId: input.approverId,
            channelId: input.channelId,
            nextMeetingDate: input.nextMeetingDate,
            reminderChannelId: input.reminderChannelId,
          },
        });

      if (!input.enabled) {
        await tx
          .update(regularMeetings)
          .set({ state: 'disabled' })
          .where(inArray(regularMeetings.state, ['queued', 'requesting', 'awaiting', 'approved']));
      }
      await recordAudit(tx, input.actor, 'regular-meeting.configure', input.channelId);

      const saved = await tx
        .select(settingsSelection)
        .from(regularMeetingSettings)
        .where(eq(regularMeetingSettings.singleton, true))
        .limit(1);
      return (saved.at(0) as MeetingSettings | undefined) ?? null;
    }),
  );
}

export async function claimRegularMeeting(selectedDay?: string): Promise<MeetingClaim | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const settingsRows = await tx
        .select()
        .from(regularMeetingSettings)
        .where(eq(regularMeetingSettings.singleton, true))
        .for('update')
        .limit(1);
      const settings = settingsRows.at(0);

      await tx.execute(sql`
        update public.regular_meetings set state = 'needs_review'
        where state in ('requesting', 'publishing') and started_at <= statement_timestamp() - interval '2 minutes'
      `);
      await tx.execute(sql`
        update public.regular_meetings set state = 'expired'
        where state in ('queued', 'awaiting')
          and coalesce(confirmation_date, meeting_date - 1) < (statement_timestamp() at time zone 'Asia/Seoul')::date
      `);
      await tx.execute(sql`
        update public.regular_meetings set state = 'needs_review'
        where state = 'approved'
          and meeting_date + meeting_time <= (statement_timestamp() at time zone 'Asia/Seoul')
      `);

      if (!settings?.enabled) return null;

      if (!selectedDay) {
        await tx.execute(sql`
          with kst as (
            select
              (statement_timestamp() at time zone 'Asia/Seoul')::date as local_day,
              (statement_timestamp() at time zone 'Asia/Seoul')::time as local_hour
          )
          insert into public.regular_meetings(meeting_date, confirmation_date, approver_id, channel_id, reminder_channel_id)
          select
            case when ${settings.nextMeetingDate}::date between kst.local_day + 1 and kst.local_day + 7
              then ${settings.nextMeetingDate}::date else kst.local_day + 1 end,
            kst.local_day,
            ${settings.approverId},
            ${settings.channelId},
            ${settings.reminderChannelId}
          from kst
          where extract(isodow from kst.local_day) = 2
            and kst.local_hour >= time '09:00'
            and not exists (
              select 1 from public.regular_meetings
              where coalesce(confirmation_date, meeting_date - 1) = kst.local_day
            )
          on conflict do nothing
        `);
        if (settings.nextMeetingDate) {
          await tx.execute(sql`
            update public.regular_meeting_settings
            set next_meeting_date = null
            where singleton
              and extract(isodow from (statement_timestamp() at time zone 'Asia/Seoul')::date) = 2
              and (statement_timestamp() at time zone 'Asia/Seoul')::time >= time '09:00'
              and next_meeting_date <= (statement_timestamp() at time zone 'Asia/Seoul')::date + 7
          `);
        }
      }

      const claimed = (await tx.execute(sql`
        with candidate as (
          select meeting_date, state
          from public.regular_meetings
          where (
            ${selectedDay ?? null}::date is null
            and state = 'queued'
            and extract(isodow from (statement_timestamp() at time zone 'Asia/Seoul')::date) = 2
            and coalesce(confirmation_date, meeting_date - 1) = (statement_timestamp() at time zone 'Asia/Seoul')::date
            and (statement_timestamp() at time zone 'Asia/Seoul')::time >= time '09:00'
          ) or (
            state = 'approved'
            and (${selectedDay ?? null}::date is null or meeting_date = ${selectedDay ?? null}::date)
            and meeting_date + meeting_time > (statement_timestamp() at time zone 'Asia/Seoul')
          )
          order by meeting_date
          for update skip locked
          limit 1
        )
        update public.regular_meetings m
        set
          state = case candidate.state when 'queued' then 'requesting' else 'publishing' end,
          started_at = statement_timestamp()
        from candidate
        where m.meeting_date = candidate.meeting_date
        returning m.meeting_date::text as meeting_date, m.state, m.approver_id, m.channel_id, m.meeting_time::text as meeting_time
      `)) as unknown as MeetingClaim[];

      return claimed.at(0) ?? null;
    }),
  );
}

export async function finishRegularMeeting(input: {
  day: string;
  expected: 'requesting' | 'publishing';
  outcome: string;
  pageUrl?: string;
  messageTs?: string;
}) {
  const { day, expected, outcome, pageUrl, messageTs } = input;
  const valid =
    (expected === 'requesting' && outcome === 'awaiting') ||
    (expected === 'publishing' &&
      Boolean(pageUrl) &&
      (outcome === 'publishing' || (outcome === 'sent' && Boolean(messageTs)))) ||
    outcome === 'needs_review';
  if (!valid) throw new DatabaseError('22023');

  await withDbError(() =>
    cmsDb()
      .update(regularMeetings)
      .set({
        state: outcome,
        ...(pageUrl ? { notionUrl: pageUrl } : {}),
        slackTs: messageTs ?? null,
      })
      .where(and(eq(regularMeetings.meetingDate, day), eq(regularMeetings.state, expected))),
  );
}

export async function claimRegularMeetingReminder(): Promise<MeetingReminderClaim | null> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      await tx.execute(sql`
        update public.regular_meetings set reminder_state = 'needs_review'
        where reminder_state = 'sending' and reminder_started_at <= statement_timestamp() - interval '2 minutes'
      `);

      const settings = await tx
        .select({ enabled: regularMeetingSettings.enabled })
        .from(regularMeetingSettings)
        .where(eq(regularMeetingSettings.singleton, true))
        .for('share')
        .limit(1);
      if (!settings.at(0)?.enabled) return null;

      const claimed = (await tx.execute(sql`
        with candidate as (
          select meeting_date
          from public.regular_meetings
          where (statement_timestamp() at time zone 'Asia/Seoul')::time >= time '09:00'
            and meeting_date = (statement_timestamp() at time zone 'Asia/Seoul')::date
            and confirmation_date is not null
            and state = 'sent'
            and reminder_state is null
            and (statement_timestamp() at time zone 'Asia/Seoul')::time < meeting_time
          for update skip locked
          limit 1
        )
        update public.regular_meetings m
        set reminder_state = 'sending', reminder_started_at = statement_timestamp()
        from candidate
        where m.meeting_date = candidate.meeting_date
        returning
          m.meeting_date::text as meeting_date,
          coalesce(m.reminder_channel_id, m.channel_id) as channel_id,
          m.meeting_time::text as meeting_time,
          m.notion_url
      `)) as unknown as MeetingReminderClaim[];

      return claimed.at(0) ?? null;
    }),
  );
}

export async function finishRegularMeetingReminder(day: string, messageTs?: string) {
  await withDbError(() =>
    cmsDb()
      .update(regularMeetings)
      .set({
        reminderState: messageTs ? 'sent' : 'needs_review',
        reminderSlackTs: messageTs ?? null,
      })
      .where(and(eq(regularMeetings.meetingDate, day), eq(regularMeetings.reminderState, 'sending'))),
  );
}

export async function canOpenRegularMeetingReschedule(day: string, memberId: string, receivedAt: string) {
  const rows = await withDbError(() =>
    cmsDb()
      .select({ state: regularMeetings.state, confirmationDate: regularMeetings.confirmationDate })
      .from(regularMeetings)
      .where(and(eq(regularMeetings.meetingDate, day), eq(regularMeetings.approverId, memberId)))
      .limit(1),
  );
  const meeting = rows.at(0);
  if (!meeting || !['requesting', 'awaiting'].includes(meeting.state)) return false;

  const dayMs = 24 * 60 * 60 * 1000;
  const confirmationStart = meeting.confirmationDate
    ? Date.parse(`${meeting.confirmationDate}T00:00:00+09:00`)
    : Date.parse(`${day}T00:00:00+09:00`) - dayMs;
  const elapsedMs = Date.parse(receivedAt) - confirmationStart;
  return elapsedMs >= 9 * 60 * 60 * 1000 && elapsedMs < dayMs;
}

export async function decideRegularMeeting(
  day: string,
  memberId: string,
  confirmed: boolean,
  atTime: string,
): Promise<'approved' | 'skipped' | 'expired' | 'unchanged'> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const decision = confirmed ? 'approved' : 'skipped';
      const rows = (await tx.execute(sql`
        select
          state,
          coalesce(confirmation_date, meeting_date - 1)::text as request_day,
          (${atTime}::timestamptz at time zone 'Asia/Seoul') >= ((coalesce(confirmation_date, meeting_date - 1) + 1)::timestamp) as is_after_midnight,
          (${atTime}::timestamptz at time zone 'Asia/Seoul') >= (coalesce(confirmation_date, meeting_date - 1) + time '09:00') as is_after_nine,
          statement_timestamp() < (((coalesce(confirmation_date, meeting_date - 1) + 1)::timestamp at time zone 'Asia/Seoul') + interval '30 seconds') as within_grace
        from public.regular_meetings
        where meeting_date = ${day}::date and approver_id = ${memberId}
        for update
      `)) as unknown as {
        state: string;
        is_after_midnight: boolean;
        is_after_nine: boolean;
        within_grace: boolean;
      }[];
      const meeting = rows.at(0);
      if (!meeting) return 'unchanged';

      if (meeting.is_after_midnight && ['requesting', 'awaiting', 'expired'].includes(meeting.state)) {
        await tx.update(regularMeetings).set({ state: 'expired' }).where(eq(regularMeetings.meetingDate, day));
        return 'expired';
      }

      if (
        (['requesting', 'awaiting'].includes(meeting.state) || (meeting.state === 'expired' && meeting.within_grace)) &&
        meeting.is_after_nine
      ) {
        await tx.update(regularMeetings).set({ state: decision }).where(eq(regularMeetings.meetingDate, day));
        return decision;
      }
      return 'unchanged';
    }),
  );
}

export async function rescheduleRegularMeeting(input: {
  day: string;
  memberId: string;
  newDay: string;
  newTime: string;
  atTime: string;
}): Promise<'approved' | 'expired' | 'unavailable' | 'invalid_date' | 'invalid_time' | 'conflict'> {
  return withDbError(() =>
    cmsDb().transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        select
          state,
          coalesce(confirmation_date, meeting_date - 1)::text as request_day,
          (${input.atTime}::timestamptz at time zone 'Asia/Seoul') < (coalesce(confirmation_date, meeting_date - 1) + time '09:00')
            or (${input.atTime}::timestamptz at time zone 'Asia/Seoul') >= ((coalesce(confirmation_date, meeting_date - 1) + 1)::timestamp) as is_expired,
          ${input.newDay}::date between (coalesce(confirmation_date, meeting_date - 1) + 1) and (coalesce(confirmation_date, meeting_date - 1) + 7) as valid_day,
          ${input.newTime}::time > time '09:00' and ${input.newTime}::time < time '24:00' as valid_time
        from public.regular_meetings
        where meeting_date = ${input.day}::date and approver_id = ${input.memberId}
        for update
      `)) as unknown as {
        state: string;
        request_day: string;
        is_expired: boolean;
        valid_day: boolean;
        valid_time: boolean;
      }[];
      const meeting = rows.at(0);
      if (!meeting || !['requesting', 'awaiting'].includes(meeting.state)) return 'unavailable';
      if (meeting.is_expired) return 'expired';
      if (!meeting.valid_day) return 'invalid_date';
      if (!meeting.valid_time) return 'invalid_time';

      try {
        await tx.transaction(async (savepoint) => {
          await savepoint
            .update(regularMeetings)
            .set({
              meetingDate: input.newDay,
              meetingTime: input.newTime,
              confirmationDate: meeting.request_day,
              state: 'approved',
            })
            .where(eq(regularMeetings.meetingDate, input.day));
        });
        return 'approved';
      } catch (error) {
        if (pgErrorCode(error) === '23505') return 'conflict';
        throw error;
      }
    }),
  );
}
