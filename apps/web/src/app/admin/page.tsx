import type { Metadata } from 'next';
import Link from 'next/link';

import { DNDLogo } from '@/lib/assets/logos';
import { adminSession, type Permission } from '@/lib/cms/permissions';

import { signOut } from './actions';
import { AdminCohortSwitcher, NormalizeAdminUrl } from './admin-cohort-switcher';
import { adminNavigation } from './admin-navigation';
import { adminHref, adminQueryParams, type AdminQuery } from './admin-route';
import { AdminMobileMenu, AdminSidebar } from './admin-sidebar';
import AdminSlackWorkspace from './admin-slack-workspace';
import { loadAdminWorkspace } from './admin-workspace-data';
import AdmissionsPanel from './admissions-panel';
import CohortManagement from './cohort-management';
import { CohortRegistration } from './cohort-registration';
import ContentPanel from './content-panel';
import HomePanel from './home-panel';
import LoginForm from './login-form';
import OverviewPanel from './overview-panel';
import SubmissionsPanel from './submissions-panel';

import styles from './styles.module.scss';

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

  const data = await loadAdminWorkspace(query, session);
  const { selected, active, invalid, canonicalHref, switcher, panel, pending } = data;
  const { groups, overviewHref, breadcrumb } = adminNavigation({
    ...data,
    waitingCount: panel?.section === 'submissions' ? panel.data.waitingCount : pending?.total,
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
            <AdminWorkspace data={data} actorPermissions={session.permissions} create={query.id === 'new'} />
          )}
        </div>
      </section>
    </div>
  );
}

function AdminWorkspace({
  data,
  actorPermissions,
  create,
}: {
  data: Awaited<ReturnType<typeof loadAdminWorkspace>>;
  actorPermissions: Permission[];
  create: boolean;
}) {
  const { panel, selected, active, cohortNumber, kind, target, eventId, params, scheduleTab } = data;
  if (!panel) return null;
  switch (panel.section) {
    case 'overview':
      return <OverviewPanel cohort={selected} data={panel.data} waiting={data.pending} />;
    case 'admissions':
      return (
        <AdmissionsPanel
          key={`${selected?.id}:${panel.tab}:${eventId}`}
          events={panel.events}
          cohort={selected}
          initialTab={panel.tab}
          initialEventId={eventId}
        />
      );
    case 'submissions':
      return (
        <SubmissionsPanel
          key={panel.data.cohortId}
          workspace={panel.data}
          cohortNumber={cohortNumber}
          target={target ? { id: target.id, kind, name: target.name, projectId: target.projectId } : undefined}
          targetMismatch={data.targetMismatch}
        />
      );
    case 'weekly-notices':
      return (
        <AdminSlackWorkspace
          tab={panel.tab}
          cohortId={selected?.id}
          cohortNumber={cohortNumber}
          week={data.week}
          hasAdmissions={data.hasAdmissions}
          hasContent={data.hasContent}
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
          {data.showRegistration && (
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
            key={`${kind}:${data.scoped ? cohortNumber : ''}`}
            kind={kind}
            rows={panel.data.rows}
            cohortNumber={data.scoped ? cohortNumber : undefined}
            initial={panel.data.initial ?? undefined}
            create={create}
            submissionLinks={data.canUseSubmissions}
          />
        )
      );
  }
}
