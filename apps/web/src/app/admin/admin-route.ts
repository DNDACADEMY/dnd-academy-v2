const routeKeys = [
  'section',
  'tab',
  'modal',
  'cohortNumber',
  'cohort',
  'kind',
  'id',
  'target',
  'view',
  'linkLabel',
  'linkState',
  'linkBefore',
  'event',
  'week',
] as const;
type RouteKey = (typeof routeKeys)[number];
type RouteParams = Partial<Record<RouteKey, string | number>>;
export type AdminQuery = Partial<Record<RouteKey | 'login', string | string[]>>;
export type AdminHref = '/admin' | `/admin?${string}` | `/admin#${string}`;
export type AdminCohort = { id: number; ordinal: number };

export function adminHref(params: RouteParams = {}, fragment: '' | '#announcements' = ''): AdminHref {
  const search = new URLSearchParams();
  for (const key of routeKeys) {
    const value = params[key];
    if (value !== undefined) search.set(key, String(value));
  }
  return search.size ? `/admin?${search}${fragment}` : fragment ? `/admin${fragment}` : '/admin';
}

export function adminReturnHref(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !value.startsWith('/admin') || value.length > 2048) return '/admin';
  const origin = 'https://admin.invalid';
  const url = new URL(value, origin);
  if (url.origin !== origin || url.pathname !== '/admin') return '/admin';
  const params = Object.fromEntries(
    routeKeys.flatMap((key) => {
      const values = url.searchParams.getAll(key);
      return values.length === 1 ? [[key, values[0]]] : [];
    }),
  );
  return adminHref(params, url.hash === '#announcements' ? url.hash : '');
}

export function adminInteger(value: string | string[] | undefined, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) return undefined;
  const number = Number(value);
  return number >= min && number <= max ? number : undefined;
}

export function resolveAdminCohort(
  query: AdminQuery,
  cohorts: AdminCohort[],
  activeId: number | null,
  related?: AdminCohort,
) {
  const legacyId =
    query.section === 'cohorts' ||
    query.section === 'weekly-notices' ||
    (query.section === 'admissions' && (query.tab === 'schedule' || query.tab === 'homepage'));
  const legacyOrdinal = query.section === 'submissions';
  const explicit = query.cohortNumber ?? (legacyId || legacyOrdinal ? query.cohort : undefined);
  const byId = query.cohortNumber === undefined && legacyId;
  const number = adminInteger(explicit, 1, byId ? Number.MAX_SAFE_INTEGER : 10000);
  const found = cohorts.find((cohort) => (byId ? cohort.id : cohort.ordinal) === number);
  const active = cohorts.find(({ id }) => id === activeId);
  return {
    selected: found ?? (explicit === undefined ? related : undefined) ?? active ?? cohorts[0],
    active,
    invalid: explicit !== undefined && !found,
  };
}

export const cohortScheduleTabs = {
  settings: '모집 · 홈페이지 버튼',
  announcements: '합격 발표 일정',
  activity: '활동 주차',
} as const;
export type CohortScheduleTab = keyof typeof cohortScheduleTabs;

const overview = { section: 'overview', tab: undefined } as const;

export function adminRoute(query: AdminQuery, hasAdmissions: boolean, hasContent: boolean, submissions: boolean) {
  const tab = typeof query.tab === 'string' ? query.tab : undefined;
  switch (query.section) {
    case 'cohorts':
      return { section: 'cohorts', tab: cohortTab(tab, query.event !== undefined, hasAdmissions) } as const;
    case 'weekly-notices':
      if (hasAdmissions && (tab === 'recruitment-alerts' || !hasContent)) {
        return { section: 'weekly-notices', tab: 'recruitment-alerts' } as const;
      }
      return hasContent
        ? ({
            section: 'weekly-notices',
            tab: tab === 'standalone' || tab === 'regular-meetings' ? tab : 'weekly',
          } as const)
        : overview;
    case 'admissions':
      return hasAdmissions ? admissionsRoute(tab) : overview;
    case 'home':
    case 'content':
      return hasContent ? ({ section: query.section, tab: undefined } as const) : overview;
    case 'submissions':
      return submissions ? ({ section: 'submissions', tab: undefined } as const) : overview;
    default:
      return overview;
  }
}

function cohortTab(tab: string | undefined, hasEvent: boolean, hasAdmissions: boolean) {
  switch (tab) {
    case 'settings':
    case 'announcements':
    case 'activity':
      return tab;
    case 'new':
      if (hasAdmissions) return tab;
  }
  return hasEvent ? ('announcements' as const) : undefined;
}

function admissionsRoute(tab: string | undefined) {
  switch (tab) {
    case 'schedule':
      return { section: 'cohorts', tab: 'announcements' } as const;
    case 'homepage':
      return { section: 'cohorts', tab: 'settings' } as const;
    case 'cohorts':
      return { section: 'cohorts', tab: 'new' } as const;
    case 'slack-alerts':
      return { section: 'weekly-notices', tab: 'recruitment-alerts' } as const;
    case 'results':
    case 'applicants':
    case 'onboarding':
    case 'organizer-applications':
      return { section: 'admissions', tab } as const;
    default:
      return { section: 'admissions', tab: 'counts' } as const;
  }
}

export function adminQueryParams(query: AdminQuery): RouteParams {
  return Object.fromEntries(routeKeys.flatMap((key) => (typeof query[key] === 'string' ? [[key, query[key]]] : [])));
}
