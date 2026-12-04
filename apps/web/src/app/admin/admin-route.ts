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
  const params = adminQueryParams(
    Object.fromEntries(
      routeKeys.map((key) => {
        const values = url.searchParams.getAll(key);
        return [key, values.length === 1 ? values[0] : values.length > 1 ? values : undefined];
      }),
    ),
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

export function adminRoute(query: AdminQuery, hasAdmissions: boolean, hasContent: boolean, submissions: boolean) {
  const tab = typeof query.tab === 'string' ? query.tab : undefined;
  if (query.section === undefined || query.section === 'overview')
    return { section: 'overview', tab: undefined } as const;
  if (query.section === 'cohorts') {
    return {
      section: 'cohorts',
      tab:
        tab === 'new' && hasAdmissions
          ? tab
          : tab === 'settings' || tab === 'announcements' || tab === 'activity'
            ? tab
            : query.event !== undefined
              ? 'announcements'
              : undefined,
    } as const;
  }
  if (query.section === 'weekly-notices') {
    if (tab === 'recruitment-alerts' && hasAdmissions) return { section: 'weekly-notices', tab } as const;
    if (hasContent)
      return { section: 'weekly-notices', tab: tab === 'standalone' ? tab : ('weekly' as const) } as const;
    if (hasAdmissions) return { section: 'weekly-notices', tab: 'recruitment-alerts' } as const;
  }
  if (query.section === 'admissions' && hasAdmissions) {
    if (tab === 'schedule') return { section: 'cohorts', tab: 'announcements' } as const;
    if (tab === 'homepage') return { section: 'cohorts', tab: 'settings' } as const;
    if (tab === 'cohorts') return { section: 'cohorts', tab: 'new' } as const;
    if (tab === 'slack-alerts') return { section: 'weekly-notices', tab: 'recruitment-alerts' } as const;
  }
  if (hasContent && query.section === 'home') return { section: 'home', tab: undefined } as const;
  if (submissions && query.section === 'submissions') return { section: 'submissions', tab: undefined } as const;
  if (hasContent && query.section === 'content') return { section: 'content', tab: undefined } as const;
  if (query.section === 'admissions' && hasAdmissions) {
    return {
      section: 'admissions',
      tab: tab === 'results' || tab === 'applicants' || tab === 'organizer-applications' ? tab : 'counts',
    } as const;
  }
  return { section: 'overview', tab: undefined } as const;
}

export function adminQueryParams(query: AdminQuery): RouteParams {
  return Object.fromEntries(routeKeys.flatMap((key) => (typeof query[key] === 'string' ? [[key, query[key]]] : [])));
}
