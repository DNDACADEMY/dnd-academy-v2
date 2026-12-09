'use client';

import { useEffect, useState } from 'react';

import { type AdmissionsApplicantList, positions } from '@/lib/cms/admissions-contract';

import type { AdminCohort } from './admin-route';
import { positionLabels } from './admissions-fields';

import countStyles from './application-count-panel.module.scss';
import styles from './styles.module.scss';

const number = new Intl.NumberFormat('ko-KR');

export function AdmissionsApplicantListCard({
  cohort,
  refreshVersion,
}: {
  cohort?: AdminCohort;
  refreshVersion: number;
}) {
  const [state, setState] = useState<{ cohortId?: number; data?: AdmissionsApplicantList; error: string }>({
    error: '',
  });
  const [busy, setBusy] = useState(false);
  const [manualRefresh, setManualRefresh] = useState(0);
  const [positionFilter, setPositionFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');

  const cohortId = cohort?.id;

  useEffect(() => {
    if (!cohortId) return;
    const controller = new AbortController();
    async function load() {
      setBusy(true);
      try {
        const response = await fetch(`/api/admin/admissions?scope=applicants&cohortId=${cohortId}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 403) {
          setState({ cohortId, data: undefined, error: '모집 담당 권한이 필요합니다.' });
          return;
        }
        if (!response.ok) throw new Error();
        const result: AdmissionsApplicantList = await response.json();
        if (controller.signal.aborted) return;
        setState({ cohortId, data: result, error: '' });
      } catch {
        if (!controller.signal.aborted) {
          setState({ cohortId, data: undefined, error: '지원자 명단을 불러오지 못했습니다. 다시 조회해 주세요.' });
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [cohortId, refreshVersion, manualRefresh]);

  const data = cohortId && state.cohortId === cohortId ? state.data : undefined;
  const error = cohortId && state.cohortId === cohortId ? state.error : '';
  const isBusy = Boolean(cohortId) && busy;

  const normalizedQuery = query.trim().toLowerCase();
  const filteredRows = (data?.rows ?? []).filter((row) => {
    if (positionFilter !== 'ALL' && row.position !== positionFilter) return false;
    if (!normalizedQuery) return true;
    return row.name.toLowerCase().includes(normalizedQuery) || row.email.toLowerCase().includes(normalizedQuery);
  });

  return (
    <section className={styles.card} aria-labelledby="registered-applicants-heading" aria-busy={isBusy}>
      <div className={styles.cardHeading}>
        <h2 id="registered-applicants-heading">등록된 지원자 명단</h2>
        <p>{cohort ? `${cohort.ordinal}기` : '선택된 기수'}에 암호화 저장된 전체 지원자 목록입니다.</p>
      </div>
      <div className={countStyles.summary}>
        <div>
          <p>전체 지원자</p>
          <strong>{data ? `${number.format(data.total)}명` : '—'}</strong>
        </div>
        <button
          type="button"
          disabled={isBusy || !cohortId}
          onClick={() => setManualRefresh((previous) => previous + 1)}
        >
          새로고침
        </button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {data && data.total > 0 && (
        <dl className={countStyles.breakdown} aria-label="직군별 지원자 수">
          {positions.map((position) => (
            <div key={position}>
              <dt>{positionLabels[position]}</dt>
              <dd>{number.format(data.counts[position] ?? 0)}명</dd>
            </div>
          ))}
        </dl>
      )}
      {data && (
        <div className={countStyles.history}>
          <div className={styles.grid}>
            <label>
              직군 필터{' '}
              <select
                aria-label="직군 필터"
                value={positionFilter}
                onChange={(event) => setPositionFilter(event.target.value)}
              >
                <option value="ALL">전체 ({number.format(data.total)}명)</option>
                {positions.map((position) => (
                  <option key={position} value={position}>
                    {positionLabels[position]} ({number.format(data.counts[position] ?? 0)}명)
                  </option>
                ))}
              </select>
            </label>
            <label>
              지원자 검색{' '}
              <input
                type="search"
                aria-label="지원자 검색"
                placeholder="이름 또는 이메일 검색"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          {filteredRows.length > 0 ? (
            <div className={countStyles.historyScroll}>
              <table aria-label="등록된 지원자 명단">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">이름</th>
                    <th scope="col">이메일</th>
                    <th scope="col">직군</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row, index) => (
                    <tr key={row.id}>
                      <td>{index + 1}</td>
                      <td>{row.name}</td>
                      <td>{row.email}</td>
                      <td>{positionLabels[row.position]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.empty}>
              {data.total === 0 ? '등록된 지원자가 없습니다.' : '검색 조건에 맞는 지원자가 없습니다.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
