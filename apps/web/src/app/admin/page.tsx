import type { Metadata } from 'next';
import Link from 'next/link';

import { DNDLogo } from '@/lib/assets/logos';
import { readAdmissions } from '@/lib/cms/admissions';
import { contentWorkspace, editableContent } from '@/lib/cms/content';
import { contentKinds } from '@/lib/cms/content-contract';
import { editableHome } from '@/lib/cms/home';
import { adminSession } from '@/lib/cms/permissions';
import { resolveSubmissionView } from '@/lib/cms/submission-contract';
import { submissionsEnabled, submissionWorkspace } from '@/lib/cms/submissions';
import { database } from '@/lib/cms/supabase';

import { signOut } from './actions';
import { AdminCohortSwitcher, NormalizeAdminUrl } from './admin-cohort-switcher';
import {
  adminHref,
  adminInteger,
  adminQueryParams,
  adminRoute,
  resolveAdminCohort,
  type AdminQuery,
} from './admin-route';
import AdmissionsPanel from './admissions-panel';
import CohortManagement from './cohort-management';
import ContentPanel from './content-panel';
import HomePanel from './home-panel';
import AdminLinkStatus from './link-status';
import LoginForm from './login-form';
import { SlackAdmissionsPanel } from './slack-admissions-panel';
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
  const showCohorts = route.section === 'cohorts';
  const showNotices = route.section === 'weekly-notices';
  const showWeeklyNotices = showNotices && route.tab === 'weekly';
  const showHome = route.section === 'home';
  const showSubmissions = route.section === 'submissions';
  const showAdmissions = route.section === 'admissions';
  const showContent = route.section === 'content';
  const showRegistration = showCohorts && route.tab === 'new';
  const kind = contentKinds.find((value) => value === query.kind) ?? 'project';
  const id = adminInteger(query.id, 0, 2147483647);
  const targetId = showSubmissions ? adminInteger(query.target, 0, 2147483647) : undefined;
  const eventId = showCohorts || (showAdmissions && route.tab === 'results') ? adminInteger(query.event) : undefined;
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
  const section = query.section === undefined && !query.tab ? undefined : route.section;
  const scoped = query.cohortNumber !== undefined || query.cohort !== undefined || Boolean(related);
  const params = {
    section,
    tab: section ? route.tab : undefined,
    cohortNumber: scoped ? cohortNumber : undefined,
    kind: showContent || (showSubmissions && targetId !== undefined) ? kind : undefined,
    id: showContent ? (query.id === 'new' ? 'new' : id) : undefined,
    target: targetId,
    event: eventId,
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
            kind: showContent ? kind : undefined,
          },
          showCohorts && route.tab === 'announcements' ? '#announcements' : '',
        ),
      ]),
    ),
  };
  const [admissions, workspace, submissions] = await Promise.all([
    !invalid && (showAdmissions || showRegistration) ? readAdmissions(session.id) : null,
    !invalid && showContent ? contentWorkspace(session.id, kind, id ?? null) : null,
    !invalid && showSubmissions ? submissionWorkspace(session.id, submissionView, cohortNumber ?? null) : null,
  ]);
  return (
    <div className={`${styles.admin} ${styles.workspace}`} data-admin-workspace>
      {!invalid && <NormalizeAdminUrl href={canonicalHref} />}
      <aside className={styles.sidebar}>
        <Link href={adminHref({ cohortNumber })} className={styles.brand}>
          <span>
            <DNDLogo aria-hidden="true" />
          </span>
          <strong>DND 관리자</strong>
        </Link>
        <AdminCohortSwitcher {...switcher} />
        <nav aria-label="관리 메뉴">
          {hasAdmissions && (
            <Link
              href={adminHref({ section: 'admissions', cohortNumber })}
              aria-current={showAdmissions ? 'page' : undefined}
            >
              모집 관리 <AdminLinkStatus />
            </Link>
          )}
          <Link href={adminHref({ section: 'cohorts', cohortNumber })} aria-current={showCohorts ? 'page' : undefined}>
            기수 관리 <AdminLinkStatus />
          </Link>
          {hasContent && (
            <div className={styles.navGroup}>
              <Link
                href={adminHref({ section: 'content', kind: 'project', cohortNumber })}
                data-section-current={showContent || showHome || showSubmissions || showWeeklyNotices || undefined}
              >
                콘텐츠 관리 <AdminLinkStatus />
              </Link>
              <Link
                className={styles.navChild}
                href={adminHref({ section: 'home', cohortNumber })}
                aria-current={showHome ? 'page' : undefined}
              >
                홈 관리 <AdminLinkStatus />
              </Link>
              {canUseSubmissions && (
                <Link
                  className={styles.navChild}
                  href={adminHref({ section: 'submissions', cohortNumber })}
                  aria-current={showSubmissions ? 'page' : undefined}
                >
                  제출 관리 <AdminLinkStatus />
                </Link>
              )}
              <Link
                className={styles.navChild}
                href={adminHref({ section: 'weekly-notices', cohortNumber })}
                aria-current={showWeeklyNotices ? 'page' : undefined}
              >
                주차 공지 <AdminLinkStatus />
              </Link>
              {contentKinds.map((value) => (
                <Link
                  className={styles.navChild}
                  key={value}
                  href={adminHref({ section: 'content', kind: value, cohortNumber })}
                  aria-current={showContent && kind === value ? 'page' : undefined}
                >
                  {contentLabels[value]} <AdminLinkStatus />
                </Link>
              ))}
            </div>
          )}
          {hasAdmissions && (
            <Link
              href={adminHref({ section: 'weekly-notices', tab: 'recruitment-alerts', cohortNumber })}
              aria-current={showNotices && !showWeeklyNotices ? 'page' : undefined}
            >
              Slack 모집 알림 <AdminLinkStatus />
            </Link>
          )}
        </nav>
        <Link href="/" className={styles.sidebarFooter}>
          홈페이지 보기 ↗
        </Link>
      </aside>
      <section className={styles.workArea}>
        <header className={styles.topbar}>
          <span>
            {showAdmissions
              ? '모집 관리'
              : showHome
                ? '콘텐츠 관리 / 홈'
                : showSubmissions
                  ? '콘텐츠 관리 / 제출'
                  : showNotices
                    ? showWeeklyNotices
                      ? '콘텐츠 관리 / 주차 공지'
                      : 'Slack 모집 알림'
                    : showCohorts
                      ? '기수 관리'
                      : `콘텐츠 관리 / ${contentLabels[kind]}`}
          </span>
          <form action={signOut}>
            <button className={styles.quiet}>로그아웃</button>
          </form>
          <AdminCohortSwitcher {...switcher} compact />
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
          ) : admissions ? (
            <AdmissionsPanel
              key={showRegistration ? 'registration' : `${selected?.id}:${route.tab}:${eventId}`}
              initial={admissions}
              cohort={selected}
              initialTab={showRegistration ? 'cohorts' : route.tab}
              initialEventId={eventId}
              registrationOnly={showRegistration}
            />
          ) : submissions ? (
            <SubmissionsPanel
              key={submissions.cohortId}
              workspace={submissions}
              cohortNumber={cohortNumber}
              target={target ? { id: target.id, kind, name: target.name, projectId: target.projectId } : undefined}
              targetMismatch={targetMismatch}
            />
          ) : showWeeklyNotices ? (
            <WeeklyNoticesPanel key={selected?.id} cohortId={selected?.id} />
          ) : showNotices ? (
            <SlackAdmissionsPanel />
          ) : showCohorts ? (
            <CohortManagement
              permissions={session.permissions}
              cohort={selected}
              activeCohortId={active?.id ?? null}
              eventId={eventId}
            />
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
