import type { Metadata } from 'next';
import nextDynamic from 'next/dynamic';
import Link from 'next/link';
import { Suspense } from 'react';

import { DNDLogo } from '@/lib/assets/logos';
import { adminSession, type Permission } from '@/lib/cms/permissions';

import { signOut } from './actions';
import { AdminCohortSwitcher, NormalizeAdminUrl } from './admin-cohort-switcher';
import { adminNavigation } from './admin-navigation';
import { adminHref, adminQueryParams, type AdminQuery } from './admin-route';
import { AdminMobileMenu, AdminSidebar } from './admin-sidebar';
import AdminSlackWorkspace from './admin-slack-workspace';
import { loadAdminPanelData, loadAdminPendingCount, loadAdminShell, type AdminShell } from './admin-workspace-data';
import CohortManagement from './cohort-management';
import LoginForm from './login-form';
import OverviewPanel from './overview-panel';

import styles from './styles.module.scss';

const AdmissionsPanel = nextDynamic(() => import('./admissions-panel'));
const SubmissionsPanel = nextDynamic(() => import('./submissions-panel'));
const HomePanel = nextDynamic(() => import('./home-panel'));
const ContentPanel = nextDynamic(() => import('./content-panel'));
const CohortRegistration = nextDynamic(() => import('./cohort-registration').then((mod) => mod.CohortRegistration));

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'DND 관리자', robots: { index: false, follow: false } };

type Props = { searchParams: Promise<AdminQuery> };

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

  const shell = await loadAdminShell(query, session);
  const { selected, active, invalid, canonicalHref, switcher } = shell;
  const panelPromise = loadAdminPanelData(shell, session);
  const pendingPromise = loadAdminPendingCount(shell, session);
  const waitingCountPromise = shell.canUseSubmissions
    ? shell.route.section === 'submissions'
      ? panelPromise
          .then((panel) => (panel?.section === 'submissions' ? panel.data.waitingCount : null))
          .catch(() => null)
      : pendingPromise.then((pending) => pending?.total ?? null).catch(() => null)
    : undefined;
  const { groups, overviewHref, breadcrumb } = adminNavigation({
    ...shell,
    waitingCountPromise,
  });
  return (
    <div className={`${styles.admin} ${styles.workspace}`} data-admin-workspace>
      {!invalid && <NormalizeAdminUrl href={canonicalHref} />}
      <AdminSidebar overviewHref={overviewHref} groups={groups} controls={<AdminCohortSwitcher {...switcher} />} />
      <section className={styles.workArea}>
        <header className={styles.topbar}>
          <AdminMobileMenu groups={groups} />
          <span className={styles.adminBreadcrumb}>{breadcrumb}</span>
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
          ) : (
            <Suspense key={canonicalHref} fallback={<AdminPanelSkeleton />}>
              <AdminWorkspace
                shell={shell}
                panelPromise={panelPromise}
                pendingPromise={pendingPromise}
                actorPermissions={session.permissions}
                create={query.id === 'new'}
              />
            </Suspense>
          )}
        </div>
      </section>
    </div>
  );
}

function AdminPanelSkeleton() {
  return (
    <div className={styles.panelSkeleton} role="status" aria-busy="true" aria-label="화면을 불러오는 중입니다">
      <div className={styles.skeletonHeader}>
        <div className={`${styles.skeletonLine} ${styles.skeletonTitle}`} />
      </div>
      <div className={styles.skeletonGrid}>
        <div className={styles.skeletonCard}>
          <div className={styles.skeletonLine} style={{ width: '45%' }} />
          <div className={styles.skeletonLine} style={{ width: '80%' }} />
        </div>
        <div className={styles.skeletonCard}>
          <div className={styles.skeletonLine} style={{ width: '55%' }} />
          <div className={styles.skeletonLine} style={{ width: '70%' }} />
        </div>
        <div className={styles.skeletonCard}>
          <div className={styles.skeletonLine} style={{ width: '50%' }} />
          <div className={styles.skeletonLine} style={{ width: '75%' }} />
        </div>
      </div>
    </div>
  );
}

async function AdminWorkspace({
  shell,
  panelPromise,
  pendingPromise,
  actorPermissions,
  create,
}: {
  shell: AdminShell;
  panelPromise: ReturnType<typeof loadAdminPanelData>;
  pendingPromise: ReturnType<typeof loadAdminPendingCount>;
  actorPermissions: Permission[];
  create: boolean;
}) {
  const panel = await panelPromise;
  const { selected, active, cohortNumber, kind, target, eventId, params, scheduleTab } = shell;
  if (!panel) return null;
  switch (panel.section) {
    case 'overview':
      return <OverviewPanel cohort={selected} data={panel.data} waiting={await pendingPromise} />;
    case 'admissions':
      return (
        <AdmissionsPanel
          key={`${selected?.id}:${panel.tab}:${eventId}`}
          events={panel.events}
          cohort={selected}
          initialTab={panel.tab}
          initialEventId={eventId}
          initialCounts={panel.initialCounts}
          initialDailyHistory={panel.initialDailyHistory}
          initialOnboarding={panel.initialOnboarding}
        />
      );
    case 'submissions':
      return (
        <SubmissionsPanel
          key={panel.data.cohortId}
          workspace={panel.data}
          cohortNumber={cohortNumber}
          target={target ? { id: target.id, kind, name: target.name, projectId: target.projectId } : undefined}
          targetMismatch={shell.targetMismatch}
        />
      );
    case 'weekly-notices':
      return (
        <AdminSlackWorkspace
          tab={panel.tab}
          cohortId={selected?.id}
          cohortNumber={cohortNumber}
          week={shell.week}
          hasAdmissions={shell.hasAdmissions}
          hasContent={shell.hasContent}
          initialData={panel.initialData}
        />
      );
    case 'cohorts':
      return (
        <>
          <CohortManagement
            permissions={actorPermissions}
            cohort={selected}
            activeCohortId={active?.id ?? null}
            eventId={eventId}
            tab={scheduleTab}
          />
          {shell.showRegistration && (
            <CohortRegistration
              returnHref={adminHref(
                { ...params, modal: undefined },
                scheduleTab === 'announcements' ? '#announcements' : '',
              )}
            />
          )}
        </>
      );
    case 'home':
      return <HomePanel initial={panel.data} cohortNumber={cohortNumber} />;
    case 'content':
      return (
        panel.data && (
          <ContentPanel
            key={`${kind}:${shell.scoped ? cohortNumber : ''}`}
            kind={kind}
            rows={panel.data.rows}
            cohortNumber={shell.scoped ? cohortNumber : undefined}
            initial={panel.data.initial ?? undefined}
            create={create}
            submissionLinks={shell.canUseSubmissions}
          />
        )
      );
  }
}
