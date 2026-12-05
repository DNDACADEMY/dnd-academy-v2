import 'server-only';
import { readCohortEvents } from '@/lib/cms/admissions';
import { contentWorkspace, editableContent } from '@/lib/cms/content';
import { contentKinds, type ContentKind } from '@/lib/cms/content-contract';
import { editableHome } from '@/lib/cms/home';
import type { Permission } from '@/lib/cms/permissions';
import { resolveSubmissionView, type SubmissionView } from '@/lib/cms/submission-contract';
import {
  organizerSubmissionHistory,
  pendingSubmissionCount,
  submissionsEnabled,
  submissionWorkspace,
} from '@/lib/cms/submissions';
import { database } from '@/lib/cms/supabase';

import { readAdminOverview } from './admin-overview-data';
import {
  adminHref,
  adminInteger,
  adminRoute,
  resolveAdminCohort,
  type AdminCohort,
  type AdminQuery,
} from './admin-route';
import { readOrganizerHistoryFilter, organizerHistoryParams } from './organizer-history-route';

export async function loadAdminWorkspace(query: AdminQuery, session: { id: string; permissions: Permission[] }) {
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
  const db = database();
  const [cohortsResult, recruitmentResult, targets, eventResult] = await Promise.all([
    db.from('cohorts').select('id,ordinal').order('ordinal', { ascending: false }),
    db.from('recruitment_controls').select('cohort_id').eq('singleton', true).maybeSingle(),
    targetId === undefined ? [] : editableContent(session.id, kind, targetId),
    eventId === undefined || !hasAdmissions
      ? null
      : db.from('admission_events').select('cohort_id').eq('id', eventId).maybeSingle(),
  ]);
  if (cohortsResult.error || recruitmentResult.error || eventResult?.error)
    throw new Error('기수 정보를 불러오지 못했습니다.');
  const cohorts = cohortsResult.data;
  const [submissionTarget] = targets;
  const related = cohorts.find(({ id, ordinal }) =>
    eventResult?.data ? id === eventResult.data.cohort_id : ordinal === submissionTarget?.cohort,
  );
  const { selected, active, invalid } = resolveAdminCohort(
    query,
    cohorts,
    recruitmentResult.data?.cohort_id ?? null,
    related,
  );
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
  const week = showWeeklyNotices ? adminInteger(query.week, 1, 52) : undefined;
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
  const [panel, pending] = await Promise.all([
    invalid
      ? null
      : loadAdminPanel({
          route,
          actor: session.id,
          selected,
          active,
          kind,
          id,
          submissionView,
          organizerHistory,
          hasAdmissions,
          hasContent,
        }),
    !invalid && canUseSubmissions && !showSubmissions
      ? pendingSubmissionCount(session.id, selected?.id ?? null).catch(() => null)
      : undefined,
  ]);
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
    cohortNumber,
    week,
    eventId,
    scoped,
    params,
    canonicalHref,
    switcher,
    panel,
    pending,
    target,
    targetMismatch,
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
    case 'admissions':
      return {
        section: route.section,
        tab: route.tab,
        events: route.tab === 'results' && selected ? await readCohortEvents(selected.id) : undefined,
      };
    case 'submissions':
      return {
        section: route.section,
        data:
          submissionView === 'organizers'
            ? await organizerSubmissionHistory(actor, selected?.ordinal ?? null, organizerHistory ?? {})
            : await submissionWorkspace(actor, submissionView, selected?.ordinal ?? null),
      };
    case 'weekly-notices':
      return { section: route.section, tab: route.tab };
    case 'cohorts':
      return { section: route.section };
    case 'home':
      return { section: route.section, data: await editableHome(actor) };
    case 'content':
      return { section: route.section, data: await contentWorkspace(actor, kind, id ?? null) };
  }
}
