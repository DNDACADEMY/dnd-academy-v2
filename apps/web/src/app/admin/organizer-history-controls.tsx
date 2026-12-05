'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';

import type { SubmissionHistoryCursor } from '@/lib/cms/submission-contract';

import { organizerHistoryHref, readOrganizerHistoryFilter } from './organizer-history-route';
import { linkStates } from './submission-workspace';

import styles from './submissions.module.scss';

export default function OrganizerHistoryControls({
  nextCursor,
  children,
}: {
  nextCursor: SubmissionHistoryCursor | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const query = Object.fromEntries(useSearchParams());
  const filter = readOrganizerHistoryFilter(query);

  return (
    <>
      <form
        key={JSON.stringify([filter.label, filter.state])}
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const next = readOrganizerHistoryFilter({
            linkLabel: String(form.get('linkLabel') ?? ''),
            linkState: String(form.get('linkState') ?? ''),
          });
          router.push(organizerHistoryHref(query, next), { scroll: false });
        }}
      >
        <label>
          링크 이름 검색
          <input
            type="search"
            name="linkLabel"
            maxLength={160}
            defaultValue={filter.label}
            placeholder="이름으로 찾기"
          />
        </label>
        <label>
          발급 내역 상태
          <select name="linkState" defaultValue={filter.state ?? ''}>
            <option value="">모든 상태</option>
            {Object.entries(linkStates).map(([state, label]) => (
              <option key={state} value={state}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">검색</button>
      </form>
      {children}
      {(filter.cursor || nextCursor) && (
        <nav className={styles.row} aria-label="발급 내역 페이지">
          {filter.cursor && (
            <Link href={organizerHistoryHref(query, { ...filter, cursor: undefined })} scroll={false}>
              첫 페이지
            </Link>
          )}
          {nextCursor && (
            <Link href={organizerHistoryHref(query, { ...filter, cursor: nextCursor })} scroll={false}>
              다음 페이지
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
