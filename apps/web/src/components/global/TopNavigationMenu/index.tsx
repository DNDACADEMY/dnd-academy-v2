'use client';

import clsx from 'clsx';
import { Route } from 'next';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState } from 'react';

import styles from './index.module.scss';

function TopNavigationMenu() {
  const pathname = usePathname() as Route;

  const [isVisibleSubNav, setIsVisibleSubNav] = useState<boolean>(false);
  const dndLinkRef = useRef<HTMLAnchorElement>(null);
  const suppressNextFocusOpenRef = useRef<boolean>(false);

  const isDNDPathname = ['/dnd/about', '/dnd/culture'].includes(pathname);

  const isActivePathname = (targetPathname: Route) =>
    targetPathname === '/' ? targetPathname === pathname : pathname?.startsWith(targetPathname);

  return (
    <ul className={styles.topNavigationMenuWrapper}>
      <li>
        <Link href="/" className={clsx(isActivePathname('/') && styles.active)}>
          홈
        </Link>
      </li>
      <li>
        <Link href="/projects" className={clsx(isActivePathname('/projects') && styles.active)}>
          프로젝트
        </Link>
      </li>
      <li>
        <Link href="/organizers" className={clsx(isActivePathname('/organizers') && styles.active)}>
          운영진
        </Link>
      </li>
      <li
        className={styles.aboutNavItem}
        onMouseLeave={() => setIsVisibleSubNav(false)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setIsVisibleSubNav(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setIsVisibleSubNav(false);
            if (document.activeElement !== dndLinkRef.current) {
              suppressNextFocusOpenRef.current = true;
              dndLinkRef.current?.focus();
              suppressNextFocusOpenRef.current = false;
            }
          }
        }}
      >
        <Link
          ref={dndLinkRef}
          href="/dnd/about"
          aria-expanded={isVisibleSubNav || isDNDPathname}
          onMouseEnter={() => setIsVisibleSubNav(true)}
          onFocus={() => {
            if (!suppressNextFocusOpenRef.current) {
              setIsVisibleSubNav(true);
            }
          }}
          className={clsx(isDNDPathname && styles.active)}
        >
          DND
        </Link>
        {(isVisibleSubNav || isDNDPathname) && (
          <ul className={styles.subNav}>
            <li>
              <Link
                href="/dnd/about"
                className={clsx(styles.subNavItem, isActivePathname('/dnd/about') && styles.activeSub)}
              >
                소개
              </Link>
            </li>
            <li>
              <Link
                href="/dnd/culture"
                className={clsx(styles.subNavItem, isActivePathname('/dnd/culture') && styles.activeSub)}
              >
                문화
              </Link>
            </li>
          </ul>
        )}
      </li>
      <li>
        <Link href="/reviews" className={clsx(isActivePathname('/reviews') && styles.active)}>
          후기
        </Link>
      </li>
    </ul>
  );
}

export default TopNavigationMenu;
