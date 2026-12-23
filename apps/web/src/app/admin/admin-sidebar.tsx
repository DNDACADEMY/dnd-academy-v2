'use client';

import Link from 'next/link';
import { type ReactNode, Suspense, use, useId, useRef } from 'react';

import { DNDLogo } from '@/lib/assets/logos';

import type { AdminHref } from './admin-route';
import AdminLinkStatus from './link-status';

import styles from './styles.module.scss';

export type AdminNavItem = {
  label: string;
  href: AdminHref;
  current?: boolean;
  count?: number;
  countPromise?: Promise<number | null>;
};
export type AdminNavGroup = { label: string; items: AdminNavItem[] };

function DeferredCountPill({ promise }: { promise: Promise<number | null> }) {
  const count = use(promise);
  if (!count || count <= 0) return null;
  return (
    <span className={styles.pill} data-tone="warning" aria-label={`승인 대기 ${count}건`}>
      {count}
    </span>
  );
}

function AdminNavigation({ groups, onNavigate }: { groups: AdminNavGroup[]; onNavigate?: () => void }) {
  return (
    <nav aria-label="관리 메뉴" className={styles.adminNavigation}>
      {groups
        .filter(({ items }) => items.length > 0)
        .map(({ label, items }) => (
          <div className={styles.adminNavGroup} role="group" aria-label={label} key={label}>
            <p aria-hidden="true">{label}</p>
            {items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.current ? 'page' : undefined}
                onNavigate={onNavigate}
              >
                {item.label}
                {item.count && item.count > 0 ? (
                  <span className={styles.pill} data-tone="warning" aria-label={`승인 대기 ${item.count}건`}>
                    {item.count}
                  </span>
                ) : item.countPromise ? (
                  <Suspense fallback={null}>
                    <DeferredCountPill promise={item.countPromise} />
                  </Suspense>
                ) : null}
                <AdminLinkStatus />
              </Link>
            ))}
          </div>
        ))}
    </nav>
  );
}

export function AdminSidebar({
  overviewHref,
  groups,
  controls,
}: {
  overviewHref: AdminHref;
  groups: AdminNavGroup[];
  controls: ReactNode;
}) {
  return (
    <aside className={styles.sidebar}>
      <Link href={overviewHref} className={styles.brand}>
        <span>
          <DNDLogo aria-hidden="true" />
        </span>
        <strong>DND 관리자</strong>
      </Link>
      {controls}
      <AdminNavigation groups={groups} />
      <Link href="/" className={styles.sidebarFooter}>
        홈페이지 보기 ↗
      </Link>
    </aside>
  );
}

export function AdminMobileMenu({ groups }: { groups: AdminNavGroup[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  return (
    <>
      <button
        ref={trigger}
        className={styles.mobileAdminMenu}
        type="button"
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => dialog.current?.showModal()}
      >
        메뉴
      </button>
      <dialog
        ref={dialog}
        className={styles.adminDrawer}
        id={id}
        aria-label="관리자 메뉴"
        onClose={() => trigger.current?.focus()}
      >
        <div className={styles.drawerHeader}>
          <strong>DND 관리자</strong>
          <button type="button" onClick={() => dialog.current?.close()}>
            메뉴 닫기
          </button>
        </div>
        <AdminNavigation groups={groups} onNavigate={() => dialog.current?.close()} />
        <Link href="/" className={styles.sidebarFooter} onNavigate={() => dialog.current?.close()}>
          홈페이지 보기 ↗
        </Link>
      </dialog>
    </>
  );
}
