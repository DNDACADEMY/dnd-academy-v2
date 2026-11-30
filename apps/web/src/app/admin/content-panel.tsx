'use client';

import Link from 'next/link';
import { useState } from 'react';

import type { ContentKind, ContentRecord, ContentSummary } from '@/lib/cms/content-contract';

import ContentEditor from './content-editor';
import { activityLabels, contentNames, Publication } from './content-panel-labels';
import AdminLinkStatus from './link-status';

import styles from './styles.module.scss';

export default function ContentPanel({
  kind,
  rows,
  initial,
  create,
  submissionLinks,
}: {
  kind: ContentKind;
  rows: ContentSummary[];
  initial?: ContentRecord;
  create: boolean;
  submissionLinks: boolean;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [activityFilter, setActivityFilter] = useState('');
  const [cohortFilter, setCohortFilter] = useState('');
  const cohorts = [...new Set(rows.flatMap(({ cohort }) => (cohort == null ? [] : [cohort])))].sort((a, b) => b - a);
  const path = `/admin?section=content&kind=${kind}` as const;
  const needle = query.trim().toLocaleLowerCase('ko-KR');
  const listed = rows.filter(
    (row) =>
      (kind !== 'organizer' || !activityFilter || row.isArchived === (activityFilter === 'former')) &&
      (!cohortFilter || String(row.cohort) === cohortFilter) &&
      (!status ||
        (status === 'published' ? row.liveRevisionId != null || row.state === 'published' : row.state === status)) &&
      (!needle ||
        [row.name, String(row.id), row.author, row.position, row.cohort ? `${row.cohort}기` : ''].some((value) =>
          value?.toLocaleLowerCase('ko-KR').includes(needle),
        )),
  );
  return (
    <>
      <div className={styles.pageHeading}>
        <div>
          <h1>{contentNames[kind]} 관리</h1>
          <p>
            {rows.length}개 항목 · 공개 중{' '}
            {rows.filter((row) => row.liveRevisionId != null || row.state === 'published').length}개
          </p>
        </div>
        <Link href={`${path}&id=new`} className={styles.primary}>
          ＋ {contentNames[kind]} 추가
        </Link>
      </div>
      <div className={styles.contentLayout}>
        <section className={`${styles.card} ${styles.library}`} aria-label={`${contentNames[kind]} 목록`}>
          <div className={styles.libraryHead}>
            <h2>
              {contentNames[kind]} 목록 <span>{listed.length}</span>
            </h2>
            <label className={styles.search}>
              <span className={styles.visuallyHidden}>{contentNames[kind]} 검색</span>
              <input
                type="search"
                value={query}
                placeholder="이름, 기수, 직군 검색"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className={styles.libraryFilters}>
              <select aria-label="게시 상태 필터" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">모든 게시 상태</option>
                <option value="published">공개 중</option>
                <option value="draft">초안</option>
                <option value="archived">비공개</option>
              </select>
              {kind === 'organizer' && (
                <select
                  aria-label="활동 상태 필터"
                  value={activityFilter}
                  onChange={(event) => setActivityFilter(event.target.value)}
                >
                  <option value="">모든 활동 상태</option>
                  <option value="active">{activityLabels.active}</option>
                  <option value="former">{activityLabels.former}</option>
                </select>
              )}
              {cohorts.length > 0 && (
                <select
                  aria-label="기수 필터"
                  value={cohortFilter}
                  onChange={(event) => setCohortFilter(event.target.value)}
                >
                  <option value="">모든 기수</option>
                  {cohorts.map((cohort) => (
                    <option key={cohort} value={cohort}>
                      {cohort}기
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          {listed.length ? (
            <ul className={styles.records}>
              {listed.map((row) => (
                <li key={row.id}>
                  <Link
                    href={`${path}&id=${row.id}`}
                    prefetch={false}
                    aria-current={initial?.id === row.id ? 'page' : undefined}
                  >
                    <span className={styles.recordMain}>
                      <strong>{row.name}</strong>
                      <small>
                        {[
                          row.cohort ? `${row.cohort}기` : '',
                          row.position,
                          row.author,
                          kind === 'organizer' && typeof row.isArchived === 'boolean'
                            ? activityLabels[row.isArchived ? 'former' : 'active']
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <span className={styles.recordIndicators}>
                      <Publication row={row} />
                      <AdminLinkStatus />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>
              {rows.length ? '검색 조건에 맞는 항목이 없습니다.' : '등록된 항목이 없습니다.'}
            </p>
          )}
        </section>
        {initial || create ? (
          <ContentEditor
            key={`${kind}:${initial?.id ?? 'new'}`}
            kind={kind}
            initial={initial}
            submissionLinks={submissionLinks}
          />
        ) : (
          <section className={`${styles.card} ${styles.emptyEditor}`}>
            <h2>편집할 {contentNames[kind]} 선택</h2>
            <p>목록에서 항목을 열거나 새 항목을 추가하세요.</p>
          </section>
        )}
      </div>
    </>
  );
}
