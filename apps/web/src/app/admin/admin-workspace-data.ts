import 'server-only';
import { readAdminCohortContext } from '@/lib/cms/admin-workspace';
import { readCohortEvents } from '@/lib/cms/admissions';
import { readApplicationCountDailyHistory, readApplicationCounts } from '@/lib/cms/application-count-snapshots';
import { contentWorkspace, editableContent } from '@/lib/cms/content';
import { contentKinds, type ContentKind } from '@/lib/cms/content-contract';
import { editableHome } from '@/lib/cms/home';
import { readOnboardingWorkspace } from '@/lib/cms/onboarding';
import type { Permission } from '@/lib/cms/permissions';
import type { MeetingPanelData } from '@/lib/cms/regular-meeting-contract';
import { readRegularMeetings } from '@/lib/cms/regular-meeting-repository';
import { regularMeetingsConfigured } from '@/lib/cms/regular-meeting-worker';
import { readSlackAdmissionSettings } from '@/lib/cms/slack-admissions';
import type { SlackAdmissionView } from '@/lib/cms/slack-admissions-contract';
import { listSlackChannels, listSlackMeetingMembers, slackBotConfigured } from '@/lib/cms/slack-bot';
import type { StandaloneNoticeWorkspace, WeeklyNoticeWorkspace } from '@/lib/cms/slack-notice-contract';
import { readNoticeChannels, readNoticeMembers } from '@/lib/cms/slack-notice-delivery';
import { readStandaloneNoticeWorkspace, readWeeklyNoticeWorkspace } from '@/lib/cms/slack-notice-repository';
import { resolveSubmissionView, type SubmissionView } from '@/lib/cms/submission-contract';
import {
  organizerSubmissionHistory,
  pendingSubmissionCount,
  submissionsEnabled,
  submissionWorkspace,
} from '@/lib/cms/submissions';

import { readAdminOverview } from './admin-overview-data';
import {
  adminHref,
  adminInteger,
  adminRoute,
  resolveAdminCohort,
  type AdminCohort,
  type AdminQuery,
} from './admin-route';
import type { AdminSlackInitialData } from './admin-slack-workspace';
import { kstDay } from './application-count-summary';
import { readOrganizerHistoryFilter, organizerHistoryParams } from './organizer-history-route';

export async function loadAdminShell(query: AdminQuery, session: { id: string; permissions: Permission[] }) {
  const hasAdmissions = session.permissions.includes('admissions');
  const hasContent = session.permissions.includes('content');
  const canUseSubmissions = hasContent && submissionsEnabled();
  const route = adminRoute(query, hasAdmissions, hasContent, canUseSubmissions);
  const showCohorts = route.section === 'cohorts';
  const showWeeklyNotices = route.section === 'weekly-notices' && route.tab === 'weekly';
  const showSubmissions = route.section === 'submissions';
  const showAdmissions = route.section === 'admissions';
  const showContent = route.section === 'content';
  const showRegistration = showCohorts && hasAdmissions && (route.tab === 'new' || query.modal === 'new-cohort');
  const scheduleTab = route.section === 'cohorts' && route.tab && route.tab !== 'new' ? route.tab : 'settings';
  const kind = contentKinds.find((value) => value === query.kind) ?? 'project';
  const id = adminInteger(query.id, 0, 2147483647);
  const targetId = showSubmissions ? adminInteger(query.target, 0, 2147483647) : undefined;
  const eventId =
    (showCohorts && scheduleTab === 'announcements') || (showAdmissions && route.tab === 'results')
      ? adminInteger(query.event)
      : undefined;
  const [context, targets] = await Promise.all([
    readAdminCohortContext(hasAdmissions ? eventId : undefined).catch(() => {
      throw new Error('기수 정보를 불러오지 못했습니다.');
    }),
    targetId === undefined ? [] : editableContent(session.id, kind, targetId),
  ]);
  const { cohorts, activeCohortId, eventCohortId } = context;
  const [submissionTarget] = targets;
  const related = cohorts.find(({ id, ordinal }) =>
    eventCohortId !== null ? id === eventCohortId : ordinal === submissionTarget?.cohort,
  );
  const { selected, active, invalid } = resolveAdminCohort(query, cohorts, activeCohortId, related);
  const targetMismatch = Boolean(
    submissionTarget &&
    kind !== 'organizer' &&
    submissionTarget.cohort != null &&
    submissionTarget.cohort !== selected?.ordinal,
  );
  const target = targetMismatch ? undefined : submissionTarget;
  const submissionView = resolveSubmissionView(
    typeof query.view === 'string' ? query.view : undefined,
    submissionTarget ? kind : undefined,
  );
  const organizerHistory =
    showSubmissions && submissionView === 'organizers' ? readOrganizerHistoryFilter(query) : undefined;
  const cohortNumber = selected?.ordinal;
  const week = showWeeklyNotices ? adminInteger(query.week, 0, 52) : undefined;
  const section = query.section === undefined && !query.tab ? undefined : route.section;
  const scoped = query.cohortNumber !== undefined || query.cohort !== undefined || Boolean(related);
  const announcementsFragment = showCohorts && route.tab === 'announcements' ? '#announcements' : '';
  const params = {
    section,
    tab: route.tab === 'new' ? scheduleTab : section ? route.tab : undefined,
    modal: showRegistration ? 'new-cohort' : undefined,
    cohortNumber: scoped ? cohortNumber : undefined,
    kind: showContent || (showSubmissions && targetId !== undefined) ? kind : undefined,
    id: showContent ? (query.id === 'new' ? 'new' : id) : undefined,
    target: targetId,
    event: eventId,
    week,
    view: showSubmissions && (query.view !== undefined || targetId !== undefined) ? submissionView : undefined,
    ...organizerHistoryParams(organizerHistory),
  } as const;
  const canonicalHref = adminHref(params, announcementsFragment);
  const switcher = {
    cohorts,
    selected,
    active,
    destinations: Object.fromEntries(
      cohorts.map(({ ordinal }) => [
        ordinal,
        adminHref(
          {
            ...params,
            cohortNumber: ordinal,
            id: undefined,
            target: undefined,
            event: undefined,
            week: undefined,
            modal: undefined,
            linkBefore: undefined,
            kind: showContent ? kind : undefined,
          },
          announcementsFragment,
        ),
      ]),
    ),
  };
  return {
    route,
    hasAdmissions,
    hasContent,
    canUseSubmissions,
    showRegistration,
    scheduleTab,
    selected,
    active,
    invalid,
    kind,
    id,
    submissionView,
    organizerHistory,
    cohortNumber,
    week,
    eventId,
    scoped,
    params,
    canonicalHref,
    switcher,
    target,
    targetMismatch,
  };
}

export type AdminShell = Awaited<ReturnType<typeof loadAdminShell>>;

export function loadAdminPanelData(shell: AdminShell, session: { id: string }) {
  if (shell.invalid) return Promise.resolve(null);
  return loadAdminPanel({
    route: shell.route,
    actor: session.id,
    selected: shell.selected,
    active: shell.active,
    kind: shell.kind,
    id: shell.id,
    submissionView: shell.submissionView,
    organizerHistory: shell.organizerHistory,
    hasAdmissions: shell.hasAdmissions,
    hasContent: shell.hasContent,
  });
}

export function loadAdminPendingCount(shell: AdminShell, session: { id: string }) {
  if (shell.invalid || !shell.canUseSubmissions || shell.route.section === 'submissions') {
    return Promise.resolve(undefined);
  }
  return pendingSubmissionCount(session.id, shell.selected?.id ?? null).catch(() => null);
}

export async function loadAdminWorkspace(query: AdminQuery, session: { id: string; permissions: Permission[] }) {
  const shell = await loadAdminShell(query, session);
  const [panel, pending] = await Promise.all([
    loadAdminPanelData(shell, session),
    loadAdminPendingCount(shell, session),
  ]);
  return {
    route: shell.route,
    hasAdmissions: shell.hasAdmissions,
    hasContent: shell.hasContent,
    canUseSubmissions: shell.canUseSubmissions,
    showRegistration: shell.showRegistration,
    scheduleTab: shell.scheduleTab,
    selected: shell.selected,
    active: shell.active,
    invalid: shell.invalid,
    kind: shell.kind,
    cohortNumber: shell.cohortNumber,
    week: shell.week,
    eventId: shell.eventId,
    scoped: shell.scoped,
    params: shell.params,
    canonicalHref: shell.canonicalHref,
    switcher: shell.switcher,
    panel,
    pending,
    target: shell.target,
    targetMismatch: shell.targetMismatch,
  };
}

async function loadAdminPanel({
  route,
  actor,
  selected,
  active,
  kind,
  id,
  submissionView,
  organizerHistory,
  hasAdmissions,
  hasContent,
}: {
  route: ReturnType<typeof adminRoute>;
  actor: string;
  selected?: AdminCohort;
  active?: AdminCohort;
  kind: ContentKind;
  id?: number;
  submissionView: SubmissionView;
  organizerHistory?: ReturnType<typeof readOrganizerHistoryFilter>;
  hasAdmissions: boolean;
  hasContent: boolean;
}) {
  switch (route.section) {
    case 'overview':
      return {
        section: route.section,
        data: await readAdminOverview({
          cohort: selected,
          activeCohort: active,
          admissionsActor: hasAdmissions ? actor : undefined,
          hasContent,
          now: Date.now(),
        }),
      };
    case 'admissions': {
      if (route.tab === 'counts' && selected) {
        const initialCounts = await readApplicationCounts(actor, selected.ordinal).catch(() => undefined);
        const latestDay = initialCounts?.hourAt ? kstDay.format(new Date(initialCounts.hourAt)) : undefined;
        const initialDailyHistory = latestDay
          ? await readApplicationCountDailyHistory(actor, selected.ordinal, latestDay)
              .then((rows) => ({ through: latestDay, rows }))
              .catch(() => undefined)
          : undefined;
        return {
          section: route.section,
          tab: route.tab,
          events: undefined,
          initialCounts,
          initialDailyHistory,
          initialOnboarding: undefined,
        };
      }
      if (route.tab === 'onboarding' && selected) {
        const [events, initialOnboarding] = await Promise.all([
          readCohortEvents(selected.id),
          readOnboardingWorkspace(actor, selected.id).catch(() => undefined),
        ]);
        return {
          section: route.section,
          tab: route.tab,
          events,
          initialCounts: undefined,
          initialDailyHistory: undefined,
          initialOnboarding,
        };
      }
      return {
        section: route.section,
        tab: route.tab,
        events:
          (route.tab === 'results' || route.tab === 'applicants') && selected
            ? await readCohortEvents(selected.id)
            : undefined,
        initialCounts: undefined,
        initialDailyHistory: undefined,
        initialOnboarding: undefined,
      };
    }
    case 'submissions':
      return {
        section: route.section,
        data:
          submissionView === 'organizers'
            ? await organizerSubmissionHistory(actor, selected?.ordinal ?? null, organizerHistory ?? {})
            : await submissionWorkspace(actor, submissionView, selected?.ordinal ?? null),
      };
    case 'weekly-notices':
      return {
        section: route.section,
        tab: route.tab,
        initialData: await loadSlackWorkspaceData(route.tab, actor, selected?.id),
      };
    case 'cohorts':
      return { section: route.section };
    case 'home':
      return { section: route.section, data: await editableHome(actor) };
    case 'content':
      return { section: route.section, data: await contentWorkspace(actor, kind, id ?? null) };
  }
}

async function loadSlackWorkspaceData(
  tab: Extract<ReturnType<typeof adminRoute>, { section: 'weekly-notices' }>['tab'],
  actor: string,
  cohortId?: number,
): Promise<AdminSlackInitialData | undefined> {
  try {
    switch (tab) {
      case 'weekly': {
        if (!cohortId) return undefined;
        const [workspace, channels, members] = await Promise.all([
          readWeeklyNoticeWorkspace(cohortId),
          readNoticeChannels(),
          readNoticeMembers(),
        ]);
        if (workspace.error) return undefined;
        return { tab: 'weekly', workspace: { ...workspace, channels, members } satisfies WeeklyNoticeWorkspace };
      }
      case 'standalone': {
        if (!cohortId) return undefined;
        const [workspace, channels, members] = await Promise.all([
          readStandaloneNoticeWorkspace(cohortId),
          readNoticeChannels(),
          readNoticeMembers(),
        ]);
        if (!workspace) return undefined;
        return {
          tab: 'standalone',
          workspace: { ...workspace, channels, members } satisfies StandaloneNoticeWorkspace,
        };
      }
      case 'regular-meetings': {
        const [workspace, channels, members] = await Promise.all([
          readRegularMeetings(actor),
          readNoticeChannels(),
          listSlackMeetingMembers().catch(() => null),
        ]);
        return {
          tab: 'regular-meetings',
          data: {
            ...workspace,
            channels,
            members,
            configured: regularMeetingsConfigured(),
          } satisfies MeetingPanelData,
        };
      }
      case 'recruitment-alerts': {
        const configured = slackBotConfigured();
        const [settings, channelState] = await Promise.all([
          readSlackAdmissionSettings(actor),
          configured
            ? listSlackChannels()
                .then((channels) => ({ connection: 'ready' as const, channels }))
                .catch(() => ({ connection: 'unavailable' as const, channels: [] }))
            : Promise.resolve({ connection: 'unconfigured' as const, channels: [] }),
        ]);
        return {
          tab: 'recruitment-alerts',
          view: { ...settings, ...channelState } satisfies SlackAdmissionView,
        };
      }
    }
  } catch {
    return undefined;
  }
}
