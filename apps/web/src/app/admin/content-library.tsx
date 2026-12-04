import Link from 'next/link';
import { type RefObject, useLayoutEffect, useRef } from 'react';

import type { ContentKind, ContentSummary } from '@/lib/cms/content-contract';

import { adminHref } from './admin-route';
import { activityLabels, contentNames, isPublic, Publication } from './content-panel-labels';
import AdminLinkStatus from './link-status';

import styles from './styles.module.scss';

const pageSize = 25;
const publicationFilters = [
  ['', '전체'],
  ['published', '공개 중'],
  ['draft', '초안'],
  ['archived', '비공개'],
] as const;

export type ListFilters = {
  query: string;
  status: string;
  activity: string;
  cohort: string;
  page: number;
};

export type ListPosition = { top: number; focusId: string };

function matches(row: ContentSummary, filters: ListFilters, needle: string) {
  return (
    (!filters.activity || row.isArchived === (filters.activity === 'former')) &&
    (!filters.cohort || String(row.cohort) === filters.cohort) &&
    (!filters.status || (filters.status === 'published' ? isPublic(row) : row.state === filters.status)) &&
    (!needle ||
      [row.name, String(row.id), row.author, row.position, row.cohort == null ? '' : `${row.cohort}기`].some((value) =>
        value?.toLocaleLowerCase('ko-KR').includes(needle),
      ))
  );
}

export function ContentLibrary({
  kind,
  cohortNumber,
  rows,
  filters,
  onFiltersChange,
  returnPositionRef,
}: {
  kind: ContentKind;
  cohortNumber?: number;
  rows: ContentSummary[];
  filters: ListFilters;
  onFiltersChange: (filters: ListFilters) => void;
  returnPositionRef: RefObject<ListPosition | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const name = contentNames[kind];
  const organizer = kind === 'organizer';
  const hasPosition = kind !== 'project';
  const cohorts = [
    ...new Set([
      ...rows.flatMap(({ cohort }) => (cohort == null ? [] : [cohort])),
      ...(cohortNumber && !organizer ? [cohortNumber] : []),
    ]),
  ].sort((a, b) => b - a);
  const destination = { section: 'content', kind, cohortNumber };
  const needle = filters.query.trim().toLocaleLowerCase('ko-KR');
  const listed = rows.filter((row) => matches(row, filters, needle));
  if (organizer) {
    listed.sort((a, b) => Number(b.isArchived === false) - Number(a.isArchived === false));
  } else {
    listed.sort((a, b) => (b.cohort ?? -1) - (a.cohort ?? -1) || b.id - a.id);
  }
  const totalPages = Math.max(1, Math.ceil(listed.length / pageSize));
  const page = Math.min(filters.page, totalPages);
  const offset = (page - 1) * pageSize;
  const visible = listed.slice(offset, offset + pageSize);
  const filtered = Boolean(needle || filters.status || filters.activity || filters.cohort);

  useLayoutEffect(() => {
    const position = returnPositionRef.current;
    if (!position) return;
    const target = document.getElementById(position.focusId) ?? heading.current;
    target?.focus({ preventScroll: true });
    document.scrollingElement?.scrollTo({ top: position.top, behavior: 'instant' });
    returnPositionRef.current = null;
  }, [returnPositionRef]);

  function updateFilters(changes: Partial<Omit<ListFilters, 'page'>>) {
    onFiltersChange({ ...filters, ...changes, page: 1 });
  }

  function showPage(nextPage: number) {
    onFiltersChange({ ...filters, page: nextPage });
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function rememberPosition(focusId: string) {
    returnPositionRef.current = { top: window.scrollY, focusId };
  }

  return (
    <>
      <div className={styles.pageHeading}>
        <div>
          <h1 tabIndex={-1} ref={heading}>
            {name} 관리
          </h1>
          <p>공개 중 {rows.filter(isPublic).length}개</p>
        </div>
        <Link
          id="content-add"
          href={adminHref({ ...destination, id: 'new' })}
          className={styles.primary}
          scroll={false}
          onNavigate={() => rememberPosition('content-add')}
        >
          ＋ {name} 추가
        </Link>
      </div>

      <section className={`${styles.card} ${styles.library}`} aria-label={`${name} 목록`}>
        <div className={styles.libraryHead}>
          <div className={styles.libraryToolbar}>
            <label>
              <span className={styles.visuallyHidden}>{name} 검색</span>
              <input
                type="search"
                value={filters.query}
                placeholder={
                  organizer
                    ? '이름, 직군, 소속 검색'
                    : kind === 'review'
                      ? '이름, 기수, 직군 검색'
                      : '프로젝트 이름, 기수 검색'
                }
                onChange={(event) => updateFilters({ query: event.target.value })}
              />
            </label>
            <div className={styles.libraryFilters}>
              <div className={styles.chips} role="group" aria-label="게시 상태 필터">
                {publicationFilters.map(([status, label]) => (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={filters.status === status}
                    onClick={() => updateFilters({ status })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {organizer && (
                <select
                  aria-label="활동 상태 필터"
                  value={filters.activity}
                  onChange={(event) => updateFilters({ activity: event.target.value })}
                >
                  <option value="">모든 활동 상태</option>
                  <option value="active">{activityLabels.active}</option>
                  <option value="former">{activityLabels.former}</option>
                </select>
              )}
              {cohorts.length > 0 && (
                <select
                  aria-label="기수 필터"
                  value={filters.cohort}
                  onChange={(event) => updateFilters({ cohort: event.target.value })}
                >
                  <option value="">모든 기수</option>
                  {cohorts.map((cohort) => (
                    <option key={cohort} value={cohort}>
                      {cohort}기
                    </option>
                  ))}
                </select>
              )}
              {filtered && (
                <button
                  type="button"
                  className={styles.quiet}
                  onClick={() => updateFilters({ query: '', status: '', activity: '', cohort: '' })}
                >
                  필터 초기화
                </button>
              )}
            </div>
          </div>
          <div className={styles.libraryMeta}>
            <p className={styles.libraryCount} role="status">
              {filtered ? `검색 결과 ${listed.length}개` : `전체 ${rows.length}개`}
              {totalPages > 1 && ` · ${offset + 1}–${offset + visible.length}번째`}
            </p>
            {totalPages > 1 && (
              <nav className={styles.libraryPager} aria-label={`${name} 목록 페이지`}>
                <div>
                  <button type="button" onClick={() => showPage(page - 1)} disabled={page === 1}>
                    이전
                  </button>
                  <span aria-live="polite">
                    {page} / {totalPages} 페이지
                  </span>
                  <button type="button" onClick={() => showPage(page + 1)} disabled={page === totalPages}>
                    다음
                  </button>
                </div>
              </nav>
            )}
          </div>
        </div>

        {visible.length ? (
          <table className={styles.contentTable} data-position={hasPosition || undefined}>
            <caption className={styles.visuallyHidden}>{name} 목록</caption>
            <thead>
              <tr>
                <th scope="col">{kind === 'project' ? '프로젝트 이름' : kind === 'review' ? '작성자' : '이름'}</th>
                <th scope="col" className={styles.listDetail}>
                  {organizer ? '활동 상태' : '기수'}
                </th>
                {hasPosition && (
                  <th scope="col" className={styles.listDetail}>
                    직군
                  </th>
                )}
                <th scope="col">게시 상태</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const focusId = `content-row-${row.id}`;
                const detail = organizer
                  ? typeof row.isArchived === 'boolean'
                    ? activityLabels[row.isArchived ? 'former' : 'active']
                    : null
                  : row.cohort == null
                    ? null
                    : `${row.cohort}기`;
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      <Link
                        id={focusId}
                        href={adminHref({ ...destination, id: row.id })}
                        prefetch={false}
                        scroll={false}
                        onNavigate={() => rememberPosition(focusId)}
                      >
                        {row.name}
                        <AdminLinkStatus />
                      </Link>
                      {row.author && <small className={styles.libraryAuthor}>{row.author}</small>}
                      <small className={styles.mobileListDetail}>
                        {[detail, row.position].filter(Boolean).join(' · ')}
                      </small>
                    </th>
                    <td className={styles.listDetail}>{detail ?? '—'}</td>
                    {hasPosition && <td className={styles.listDetail}>{row.position || '—'}</td>}
                    <td>
                      <div className={styles.libraryBadges}>
                        {row.state === 'draft' && isPublic(row) && (
                          <span className={styles.pill} data-tone="success">
                            공개 중
                          </span>
                        )}
                        <Publication row={row} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className={styles.empty}>
            {rows.length ? '검색 조건에 맞는 항목이 없습니다.' : '등록된 항목이 없습니다.'}
          </p>
        )}
      </section>
    </>
  );
}
