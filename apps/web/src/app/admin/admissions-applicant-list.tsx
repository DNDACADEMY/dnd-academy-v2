'use client';

import { useEffect, useState } from 'react';

import {
  type AdmissionsApplicantItem,
  type AdmissionsApplicantList,
  type AdmissionsState,
  positions,
  statuses,
} from '@/lib/cms/admissions-contract';

import type { AdminCohort } from './admin-route';
import { readAdmissionApplicants } from './admissions-api';
import { positionLabels } from './admissions-fields';
import type { AdmissionsRequests } from './use-admissions-requests';

import countStyles from './application-count-panel.module.scss';
import styles from './styles.module.scss';

const number = new Intl.NumberFormat('ko-KR');
const statusLabels = { NONE: '미정', PASSED: '합격', FAILED: '불합격', WAITLISTED: '예비 합격' } as const;

export function AdmissionsApplicantListCard({
  cohort,
  events = [],
  requests,
  refreshVersion,
}: {
  cohort?: AdminCohort;
  events?: AdmissionsState['events'];
  requests: AdmissionsRequests;
  refreshVersion: number;
}) {
  const [state, setState] = useState<{ cohortId?: number; data?: AdmissionsApplicantList; error: string }>({
    error: '',
  });
  const [busy, setBusy] = useState(false);
  const [manualRefresh, setManualRefresh] = useState(0);
  const [positionFilter, setPositionFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [eventId, setEventId] = useState(() => events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0);

  const cohortId = cohort?.id;
  const activeEventId = events.some(({ id }) => id === eventId)
    ? eventId
    : (events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0);

  useEffect(() => {
    if (!cohortId) return;
    const controller = new AbortController();
    async function load() {
      setBusy(true);
      try {
        const result = await readAdmissionApplicants(cohortId!, controller.signal, activeEventId || undefined);
        if (controller.signal.aborted) return;
        setState({ cohortId, data: result, error: '' });
      } catch (caught) {
        if (!controller.signal.aborted) {
          const message =
            caught instanceof Error && caught.message === '모집 담당 권한이 필요합니다.'
              ? caught.message
              : '지원자 명단을 불러오지 못했습니다. 다시 조회해 주세요.';
          setState({ cohortId, data: undefined, error: message });
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [cohortId, activeEventId, refreshVersion, manualRefresh]);

  const data = cohortId && state.cohortId === cohortId ? state.data : undefined;
  const error = cohortId && state.cohortId === cohortId ? state.error : '';
  const isBusy = Boolean(cohortId) && busy;
  const rowDisabled = isBusy || requests.disabled;

  const normalizedQuery = query.trim().toLowerCase();
  const filteredRows = (data?.rows ?? []).filter((row) => {
    if (positionFilter !== 'ALL' && row.position !== positionFilter) return false;
    if (!normalizedQuery) return true;
    return row.name.toLowerCase().includes(normalizedQuery) || row.email.toLowerCase().includes(normalizedQuery);
  });

  async function changePosition(row: AdmissionsApplicantItem, nextPosition: (typeof positions)[number]) {
    if (!cohortId || nextPosition === row.position) return;
    await requests.save(
      { action: 'update-applicant', cohortId, applicantId: row.id, position: nextPosition },
      async () => setManualRefresh((previous) => previous + 1),
    );
  }

  async function changeStatus(row: AdmissionsApplicantItem, nextStatus: (typeof statuses)[number]) {
    if (!activeEventId || nextStatus === (row.status ?? 'NONE')) return;
    await requests.save(
      {
        action: 'results',
        eventId: activeEventId,
        rows: [{ name: row.name, email: row.email, status: nextStatus }],
      },
      async () => setManualRefresh((previous) => previous + 1),
    );
  }

  async function removeApplicant(row: AdmissionsApplicantItem) {
    if (!cohortId) return;
    if (!window.confirm(`${row.name} (${row.email}) 지원자를 삭제할까요? 연결된 합격 결과도 함께 삭제됩니다.`)) return;
    await requests.save({ action: 'delete-applicant', cohortId, applicantId: row.id }, async () =>
      setManualRefresh((previous) => previous + 1),
    );
  }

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
            {events.length > 0 && (
              <label>
                발표 이벤트{' '}
                <select
                  aria-label="명단 발표 이벤트"
                  value={activeEventId}
                  disabled={rowDisabled}
                  onChange={(event) => setEventId(Number(event.target.value))}
                >
                  {events.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · #{item.id}
                      {item.is_current ? ' · 현재' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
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
                    {activeEventId > 0 && <th scope="col">합불 결과</th>}
                    <th scope="col">관리</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row, index) => (
                    <tr key={row.id}>
                      <td>{index + 1}</td>
                      <td>{row.name}</td>
                      <td>{row.email}</td>
                      <td>
                        <select
                          aria-label={`${row.name} 직군`}
                          value={row.position}
                          disabled={rowDisabled}
                          onChange={(event) => {
                            const next = positions.find((value) => value === event.target.value);
                            if (next) void changePosition(row, next);
                          }}
                        >
                          {positions.map((position) => (
                            <option key={position} value={position}>
                              {positionLabels[position]}
                            </option>
                          ))}
                        </select>
                      </td>
                      {activeEventId > 0 && (
                        <td>
                          <select
                            aria-label={`${row.name} 합불 결과`}
                            value={row.status ?? 'NONE'}
                            disabled={rowDisabled}
                            onChange={(event) => {
                              const next = statuses.find((value) => value === event.target.value);
                              if (next) void changeStatus(row, next);
                            }}
                          >
                            {statuses.map((status) => (
                              <option key={status} value={status}>
                                {statusLabels[status]}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                      <td>
                        <button
                          type="button"
                          className={styles.secondary}
                          disabled={rowDisabled}
                          onClick={() => void removeApplicant(row)}
                        >
                          삭제
                        </button>
                      </td>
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
