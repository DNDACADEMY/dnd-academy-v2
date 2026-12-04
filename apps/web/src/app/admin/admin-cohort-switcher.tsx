'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { adminHref, adminQueryParams, type AdminCohort, type AdminHref } from './admin-route';
import { confirmAdminNavigation } from './use-unsaved-changes';

import styles from './styles.module.scss';

export function AdminCohortSwitcher({
  cohorts,
  selected,
  active,
  destinations,
  compact = false,
}: {
  cohorts: AdminCohort[];
  selected?: AdminCohort;
  active?: AdminCohort;
  destinations: Record<number, AdminHref>;
  compact?: boolean;
}) {
  const router = useRouter();
  return (
    <label className={compact ? styles.mobileCohortSwitcher : styles.sidebarCohortSwitcher}>
      조회 기수
      <select
        value={selected?.ordinal ?? ''}
        disabled={!cohorts.length}
        onChange={(event) => {
          const href = destinations[Number(event.target.value)];
          if (href && confirmAdminNavigation()) router.push(href);
        }}
      >
        {!cohorts.length && <option value="">등록된 기수 없음</option>}
        {cohorts.map(({ id, ordinal }) => (
          <option key={id} value={ordinal}>
            {ordinal}기{id === active?.id ? ' · 홈페이지 노출 중' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export function NormalizeAdminUrl({ href }: { href: AdminHref }) {
  const router = useRouter();
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const next = href.includes('#') ? href : href + hash;
    if (hash === '#announcements') {
      const params = new URL(next, window.location.origin).searchParams;
      if (params.get('section') === 'cohorts' && !params.has('tab') && !params.has('modal')) {
        router.replace(
          adminHref({ ...adminQueryParams(Object.fromEntries(params)), tab: 'announcements' }, '#announcements'),
        );
        return;
      }
    }
    if (pathname + search + hash !== next) window.history.replaceState(null, '', next);
    if (next.endsWith('#announcements')) document.getElementById('announcements')?.scrollIntoView();
  }, [href, router]);
  return null;
}
