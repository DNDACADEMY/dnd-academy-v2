import { adminHref, adminReturnHref, adminRoute, resolveAdminCohort } from './admin-route';

const cohorts = [
  { id: 42, ordinal: 16 },
  { id: 16, ordinal: 15 },
];
const choose = (query: Parameters<typeof resolveAdminCohort>[0]) => resolveAdminCohort(query, cohorts, 42);

it('resolves legacy cohort IDs and ordinals independently even when they collide', () => {
  expect(choose({ section: 'weekly-notices', cohort: '42' }).selected).toEqual(cohorts[0]);
  expect(choose({ section: 'cohorts', cohort: '16' }).selected).toEqual(cohorts[1]);
  expect(choose({ section: 'submissions', cohort: '16' }).selected).toEqual(cohorts[0]);
  expect(choose({ section: 'admissions', tab: 'schedule', cohort: '16' }).selected).toEqual(cohorts[1]);
});

it('prefers the new parameter and never treats an invalid explicit value as a different namespace', () => {
  expect(choose({ section: 'cohorts', cohortNumber: '16', cohort: '16' }).selected).toEqual(cohorts[0]);
  expect(choose({ section: 'cohorts', cohort: '15' })).toMatchObject({ selected: cohorts[0], invalid: true });
  for (const value of ['9999', '', '1e1', ['15', '16']]) {
    expect(choose({ section: 'cohorts', cohortNumber: value, cohort: '42' }).invalid).toBe(true);
  }
});

it('keeps the active homepage cohort distinct from the chosen, related, and latest cohort', () => {
  expect(choose({ cohortNumber: '15' })).toEqual({ selected: cohorts[1], active: cohorts[0], invalid: false });
  expect(resolveAdminCohort({ section: 'submissions' }, cohorts, 42, cohorts[1]).selected).toEqual(cohorts[1]);
  expect(resolveAdminCohort({}, cohorts, null).selected).toEqual(cohorts[0]);
  expect(resolveAdminCohort({}, [], null)).toEqual({ selected: undefined, active: undefined, invalid: false });
});

it.each([
  ['admissions', undefined, 'admissions', 'counts'],
  ['admissions', 'results', 'admissions', 'results'],
  ['admissions', 'applicants', 'admissions', 'applicants'],
  ['admissions', 'organizer-applications', 'admissions', 'organizer-applications'],
  ['admissions', 'schedule', 'cohorts', 'announcements'],
  ['admissions', 'homepage', 'cohorts', 'settings'],
  ['admissions', 'cohorts', 'cohorts', 'new'],
  ['admissions', 'slack-alerts', 'weekly-notices', 'recruitment-alerts'],
  ['weekly-notices', undefined, 'weekly-notices', 'weekly'],
  ['submissions', undefined, 'submissions', undefined],
  ['home', undefined, 'home', undefined],
  ['content', undefined, 'content', undefined],
])('maps the %s / %s bookmark to its allowed page', (section, tab, expectedSection, expectedTab) => {
  expect(adminRoute({ section, tab }, true, true, true)).toEqual({ section: expectedSection, tab: expectedTab });
});

it('opens the overview by default and preserves the explicit admissions landing', () => {
  expect(adminRoute({}, true, true, true)).toEqual({ section: 'overview', tab: undefined });
  expect(adminRoute({ section: 'overview' }, true, false, false).section).toBe('overview');
  expect(adminRoute({ section: 'admissions' }, true, true, true).tab).toBe('counts');
});

it('does not route restricted tabs to gated workspaces', () => {
  expect(adminRoute({ section: 'submissions' }, false, true, false).section).toBe('overview');
  expect(adminRoute({ section: 'weekly-notices', tab: 'recruitment-alerts' }, false, true, true).tab).toBe('weekly');
  expect(adminRoute({ section: 'weekly-notices' }, true, false, false).tab).toBe('recruitment-alerts');
  expect(adminRoute({ section: 'weekly-notices', tab: 'standalone' }, false, true, false).tab).toBe('standalone');
  expect(adminRoute({ section: 'weekly-notices', tab: 'standalone' }, true, false, false).tab).toBe(
    'recruitment-alerts',
  );
  expect(adminRoute({ section: 'cohorts', tab: 'new' }, false, true, true).tab).toBeUndefined();
});

it('preserves the task and announcements fragment across login without accepting external routes', () => {
  const bookmark = '/admin?section=cohorts&cohort=42&event=901#announcements';
  expect(adminReturnHref(bookmark)).toBe(bookmark);
  expect(adminReturnHref('/admin?section=content&kind=project&id=new&login=failed')).toBe(
    '/admin?section=content&kind=project&id=new',
  );
  for (const url of ['//example.com/admin', 'https://example.com/admin', '/admin/home-preview', '/admin/../other']) {
    expect(adminReturnHref(url)).toBe('/admin');
  }
  expect(adminHref({ section: 'submissions', cohortNumber: 16, kind: 'project', target: 0, view: 'teams' })).toBe(
    '/admin?section=submissions&cohortNumber=16&kind=project&target=0&view=teams',
  );
});

it('discards duplicate query parameters and keeps event fallback after route authorization', () => {
  expect(adminReturnHref('/admin?section=cohorts&cohortNumber=15&cohortNumber=16&event=901')).toBe(
    '/admin?section=cohorts&event=901',
  );
  expect(adminRoute({ section: 'cohorts', tab: 'new', event: '901' }, false, true, true)).toEqual({
    section: 'cohorts',
    tab: 'announcements',
  });
  expect(adminRoute({ section: 'admissions', tab: 'homepage' }, false, true, true).section).toBe('overview');
});
