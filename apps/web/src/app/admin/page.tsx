import type { Metadata } from 'next';
import Link from 'next/link';

import { DNDLogo } from '@/lib/assets/logos';
import { readCohortEvents } from '@/lib/cms/admissions';
import { contentWorkspace, editableContent } from '@/lib/cms/content';
import { contentKinds } from '@/lib/cms/content-contract';
import { editableHome } from '@/lib/cms/home';
import { adminSession } from '@/lib/cms/permissions';
import { resolveSubmissionView } from '@/lib/cms/submission-contract';
import { pendingSubmissionCount, submissionsEnabled, submissionWorkspace } from '@/lib/cms/submissions';
import { database } from '@/lib/cms/supabase';

import { signOut } from './actions';
import { AdminCohortSwitcher, NormalizeAdminUrl } from './admin-cohort-switcher';
import { readAdminOverview } from './admin-overview-data';
import {
  adminHref,
  adminInteger,
  adminQueryParams,
  adminRoute,
  resolveAdminCohort,
  type AdminQuery,
} from './admin-route';
import { AdminMobileMenu, AdminSidebar, type AdminNavGroup } from './admin-sidebar';
import AdmissionsPanel from './admissions-panel';
import CohortManagement from './cohort-management';
import { CohortRegistration } from './cohort-registration';
import ContentPanel from './content-panel';
import HomePanel from './home-panel';
import LoginForm from './login-form';
import OverviewPanel from './overview-panel';
import { SlackAdmissionsPanel } from './slack-admissions-panel';
import StandaloneNoticesPanel from './standalone-notices-panel';
import SubmissionsPanel from './submissions-panel';
import WeeklyNoticesPanel from './weekly-notices-panel';

import styles from './styles.module.scss';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'DND 관리자', robots: { index: false, follow: false } };

type Props = { searchParams: Promise<AdminQuery> };
const contentLabels = { project: '프로젝트', organizer: '운영진', review: '후기' };

const loginMessages: Readonly<Record<string, string>> = {
  failed: '이메일, 비밀번호와 관리자 권한을 확인해 주세요.',
  limited: '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.',
  unavailable: '지금은 로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
};

export default async function Admin({ searchParams }: Props) {
  const query = await searchParams;
  const session = await adminSession();
  const loginMessage =
    typeof query.login === 'string' && Object.hasOwn(loginMessages, query.login) ? loginMessages[query.login] : null;
  if (!session?.permissions.length) {
    return (
      <div className={`${styles.admin} ${styles.loginLayout}`} data-admin-workspace>
        <aside className={styles.loginBrand}>
          <Link href="/" className={styles.brand}>
            <span>
              <DNDLogo aria-hidden="true" />
            </span>{' '}
            DND
          </Link>
          <div>
            <p>운영진 전용</p>
            <h1>DND 관리자</h1>
            <p>모집과 홈페이지 콘텐츠를 관리하는 공간입니다.</p>
          </div>
          <Link href="/" className={styles.backLink}>
            홈페이지로 돌아가기 ↗
          </Link>
        </aside>
        <section className={styles.loginCard}>
          <h2>{session ? '접근 권한이 필요합니다' : '관리자 로그인'}</h2>
          <p className={styles.muted}>
            {session ? '모집 또는 콘텐츠 관리 권한을 확인해 주세요.' : '등록된 운영진 계정으로 로그인하세요.'}
          </p>
          {loginMessage && (
            <p role="alert" className={styles.error}>
              {loginMessage}
            </p>
          )}
          {session ? (
            <form action={signOut}>
              <button>로그아웃</button>
            </form>
          ) : (
            <LoginForm disabled={!process.env.DND_SUPABASE_URL} returnTo={adminHref(adminQueryParams(query))} />
          )}
          {!process.env.DND_SUPABASE_URL && <p className={styles.muted}>관리자 서비스 연결을 준비 중입니다.</p>}
        </section>
      </div>
    );
  }

  const hasAdmissions = session.permissions.includes('admissions');
  const hasContent = session.permissions.includes('content');
  const canUseSubmissions = hasContent && submissionsEnabled();
  const route = adminRoute(query, hasAdmissions, hasContent, canUseSubmissions);
  const showOverview = route.section === 'overview';
  const showCohorts = route.section === 'cohorts';
  const showNotices = route.section === 'weekly-notices';
  const showWeeklyNotices = showNotices && route.tab === 'weekly';
  const showStandaloneNotices = showNotices && route.tab === 'standalone';
  const showHome = route.section === 'home';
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
  const cohortNumber = selected?.ordinal;
  const week = showWeeklyNotices ? adminInteger(query.week, 1, 52) : undefined;
  const section = query.section === undefined && !query.tab ? undefined : route.section;
  const scoped = query.cohortNumber !== undefined || query.cohort !== undefined || Boolean(related);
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
  } as const;
  const canonicalHref = adminHref(params, showCohorts && route.tab === 'announcements' ? '#announcements' : '');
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
            kind: showContent ? kind : undefined,
          },
          showCohorts && route.tab === 'announcements' ? '#announcements' : '',
        ),
      ]),
    ),
  };
  const [events, workspace, submissions, overview, pending] = await Promise.all([
    !invalid && showAdmissions && route.tab === 'results' && selected ? readCohortEvents(selected.id) : undefined,
    !invalid && showContent ? contentWorkspace(session.id, kind, id ?? null) : null,
    !invalid && showSubmissions ? submissionWorkspace(session.id, submissionView, cohortNumber ?? null) : null,
    !invalid && showOverview
      ? readAdminOverview({
          cohort: selected,
          activeCohort: active,
          admissionsActor: hasAdmissions ? session.id : undefined,
          hasContent,
          now: Date.now(),
        })
      : null,
    !invalid && canUseSubmissions && !showSubmissions
      ? pendingSubmissionCount(session.id, selected?.id ?? null).catch(() => null)
      : undefined,
  ]);
  const waitingCount = submissions?.waitingCount ?? pending?.total;
  const overviewHref = adminHref({ cohortNumber });
  const groups: AdminNavGroup[] = [
    { label: '개요', items: [{ label: '운영 대시보드', href: overviewHref, current: showOverview }] },
    {
      label: '모집 · 기수 운영',
      items: [
        ...(hasAdmissions
          ? [
              {
                label: '모집 현황 & 분석',
                href: adminHref({ section: 'admissions', tab: 'counts', cohortNumber }),
                current: showAdmissions && (route.tab === 'counts' || route.tab === 'organizer-applications'),
              },
              {
                label: '지원자 & 합격 발표',
                href: adminHref({ section: 'admissions', tab: 'results', cohortNumber }),
                current: showAdmissions && (route.tab === 'results' || route.tab === 'applicants'),
              },
            ]
          : []),
        { label: '기수 · 일정 관리', href: adminHref({ section: 'cohorts', cohortNumber }), current: showCohorts },
        {
          label: 'Slack 공지 · 알림',
          href: adminHref({
            section: 'weekly-notices',
            tab: hasContent ? 'weekly' : 'recruitment-alerts',
            cohortNumber,
          }),
          current: showNotices,
        },
      ],
    },
    {
      label: '홈페이지 콘텐츠',
      items: hasContent
        ? [
            ...(canUseSubmissions
              ? [
                  {
                    label: '제출 관리',
                    href: adminHref({ section: 'submissions', cohortNumber }),
                    current: showSubmissions,
                    count: waitingCount,
                  },
                ]
              : []),
            { label: '홈 화면 관리', href: adminHref({ section: 'home', cohortNumber }), current: showHome },
            ...contentKinds.map((value) => ({
              label: contentLabels[value],
              href: adminHref({ section: 'content', kind: value, cohortNumber }),
              current: showContent && kind === value,
            })),
          ]
        : [],
    },
  ];
  return (
    <div className={`${styles.admin} ${styles.workspace}`} data-admin-workspace>
      {!invalid && <NormalizeAdminUrl href={canonicalHref} />}
      <AdminSidebar overviewHref={overviewHref} groups={groups} controls={<AdminCohortSwitcher {...switcher} />} />
      <section className={styles.workArea}>
        <header className={styles.topbar}>
          <AdminMobileMenu groups={groups} />
          <span className={styles.adminBreadcrumb}>
            {showOverview
              ? '운영 대시보드'
              : showAdmissions
                ? route.tab === 'results' || route.tab === 'applicants'
                  ? '지원자 & 합격 발표'
                  : '모집 현황 & 분석'
                : showHome
                  ? '콘텐츠 관리 / 홈'
                  : showSubmissions
                    ? '콘텐츠 관리 / 제출'
                    : showNotices
                      ? 'Slack 공지 · 알림'
                      : showCohorts
                        ? '기수 · 일정 관리'
                        : `콘텐츠 관리 / ${contentLabels[kind]}`}
          </span>
          <AdminCohortSwitcher {...switcher} compact />
          <form action={signOut}>
            <button className={styles.quiet}>로그아웃</button>
          </form>
        </header>
        <div className={styles.canvas}>
          {selected && active && selected.id !== active.id && (
            <p className={styles.cohortContext}>
              {selected.ordinal}기 조회 중 · 현재 홈페이지 모집 기수는 {active.ordinal}기입니다.
            </p>
          )}
          {invalid ? (
            <section className={styles.card}>
              <h1>조회 기수를 확인해 주세요</h1>
              <p>요청한 기수를 찾을 수 없습니다.</p>
              {selected && (
                <Link href={switcher.destinations[selected.ordinal] ?? '/admin'}>{selected.ordinal}기로 이동</Link>
              )}
            </section>
          ) : overview ? (
            <OverviewPanel cohort={selected} data={overview} waiting={pending} />
          ) : showAdmissions ? (
            <AdmissionsPanel
              key={`${selected?.id}:${route.tab}:${eventId}`}
              events={events}
              cohort={selected}
              initialTab={route.tab}
              initialEventId={eventId}
            />
          ) : submissions ? (
            <SubmissionsPanel
              key={submissions.cohortId}
              workspace={submissions}
              cohortNumber={cohortNumber}
              target={target ? { id: target.id, kind, name: target.name, projectId: target.projectId } : undefined}
              targetMismatch={targetMismatch}
            />
          ) : showNotices ? (
            <section className={styles.fields} aria-labelledby="admin-slack-heading">
              <h1 id="admin-slack-heading">Slack 공지 · 알림</h1>
              {hasContent && (
                <nav className={`${styles.tabs} ${styles.slackTabs}`} aria-label="Slack 공지 · 알림">
                  <Link
                    href={adminHref({ section: 'weekly-notices', tab: 'weekly', cohortNumber })}
                    aria-current={showWeeklyNotices ? 'page' : undefined}
                  >
                    주차 공지 발송
                  </Link>
                  <Link
                    href={adminHref({ section: 'weekly-notices', tab: 'standalone', cohortNumber })}
                    aria-current={showStandaloneNotices ? 'page' : undefined}
                  >
                    별도 공지 발송
                  </Link>
                  {hasAdmissions && (
                    <Link
                      href={adminHref({ section: 'weekly-notices', tab: 'recruitment-alerts', cohortNumber })}
                      aria-current={route.tab === 'recruitment-alerts' ? 'page' : undefined}
                    >
                      모집 요약 자동 알림
                    </Link>
                  )}
                </nav>
              )}
              {showWeeklyNotices ? (
                <WeeklyNoticesPanel key={`${selected?.id}:${week}`} cohortId={selected?.id} initialWeek={week} />
              ) : showStandaloneNotices ? (
                <StandaloneNoticesPanel key={selected?.id} cohortId={selected?.id} />
              ) : (
                <SlackAdmissionsPanel />
              )}
            </section>
          ) : showCohorts ? (
            <>
              <CohortManagement
                permissions={session.permissions}
                cohort={selected}
                activeCohortId={active?.id ?? null}
                eventId={eventId}
                tab={scheduleTab}
              />
              {showRegistration && (
                <CohortRegistration
                  returnHref={adminHref(
                    { ...params, modal: undefined },
                    scheduleTab === 'announcements' ? '#announcements' : '',
                  )}
                />
              )}
            </>
          ) : showHome ? (
            <HomePanel initial={await editableHome(session.id)} cohortNumber={cohortNumber} />
          ) : (
            workspace && (
              <ContentPanel
                key={`${kind}:${scoped ? cohortNumber : ''}`}
                kind={kind}
                rows={workspace.rows}
                cohortNumber={scoped ? cohortNumber : undefined}
                initial={workspace.initial ?? undefined}
                create={query.id === 'new'}
                submissionLinks={canUseSubmissions}
              />
            )
          )}
        </div>
      </section>
    </div>
  );
}
