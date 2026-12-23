import { contentKinds, type ContentKind } from '@/lib/cms/content-contract';

import { adminHref, type adminRoute } from './admin-route';
import type { AdminNavGroup } from './admin-sidebar';

const contentLabels = { project: '프로젝트', organizer: '운영진', review: '후기' };

type NavigationContext = {
  route: ReturnType<typeof adminRoute>;
  hasAdmissions: boolean;
  hasContent: boolean;
  canUseSubmissions: boolean;
  kind: ContentKind;
  cohortNumber?: number;
  waitingCount?: number;
  waitingCountPromise?: Promise<number | null>;
};

export function adminNavigation({
  route,
  hasAdmissions,
  hasContent,
  canUseSubmissions,
  kind,
  cohortNumber,
  waitingCount,
  waitingCountPromise,
}: NavigationContext) {
  const overviewHref = adminHref({ cohortNumber });
  const showOverview = route.section === 'overview';
  const showCohorts = route.section === 'cohorts';
  const showNotices = route.section === 'weekly-notices';
  const showHome = route.section === 'home';
  const showSubmissions = route.section === 'submissions';
  const showAdmissions = route.section === 'admissions';
  const showContent = route.section === 'content';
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
                current:
                  showAdmissions &&
                  (route.tab === 'results' || route.tab === 'applicants' || route.tab === 'onboarding'),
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
                    countPromise: waitingCountPromise,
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
  return { groups, overviewHref, breadcrumb: adminBreadcrumb(route, kind) };
}

function adminBreadcrumb(route: NavigationContext['route'], kind: ContentKind) {
  switch (route.section) {
    case 'overview':
      return '운영 대시보드';
    case 'admissions':
      return route.tab === 'results' || route.tab === 'applicants' || route.tab === 'onboarding'
        ? '지원자 & 합격 발표'
        : '모집 현황 & 분석';
    case 'home':
      return '콘텐츠 관리 / 홈';
    case 'submissions':
      return '콘텐츠 관리 / 제출';
    case 'weekly-notices':
      return 'Slack 공지 · 알림';
    case 'cohorts':
      return '기수 · 일정 관리';
    case 'content':
      return `콘텐츠 관리 / ${contentLabels[kind]}`;
  }
}
