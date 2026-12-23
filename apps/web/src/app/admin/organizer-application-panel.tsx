'use client';

import { useEffect, useState } from 'react';

import {
  hourMs,
  type OrganizerApplicationDashboard,
  organizerApplicationPageSize,
} from '@/lib/cms/organizer-application-contract';

import { adminGet, AdminRequestError } from './admin-request';

import styles from './application-count-panel.module.scss';
import adminStyles from './styles.module.scss';

const refreshDelayMs = 2 * 60 * 1000;
const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'short',
  timeStyle: 'short',
});
const number = new Intl.NumberFormat('ko-KR');

function DateTime({ value }: { value: string }) {
  return <time dateTime={value}>{time.format(new Date(value))} KST</time>;
}

function syncMessage(data: OrganizerApplicationDashboard, checkedAt: number) {
  if (!data.configured) return '응답 시트 연결이 필요합니다.';
  if (data.attemptedSlot && data.attemptedSlot !== data.successfulSlot) return '최근 동기화에 실패했습니다.';
  if (!data.successfulSlot) return '첫 동기화를 기다리고 있습니다.';
  const expectedSlot = Math.floor((checkedAt - refreshDelayMs) / hourMs) * hourMs;
  return Date.parse(data.successfulSlot) < expectedSlot ? '최근 정각 집계가 아직 반영되지 않았습니다.' : '';
}

export function OrganizerApplicationPanel() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<OrganizerApplicationDashboard>();
  const [checkedAt, setCheckedAt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      setBusy(true);
      try {
        const result = await adminGet<OrganizerApplicationDashboard>('/api/admin/admissions/organizers?page=' + page, {
          signal: controller.signal,
          fallbackMessage: '지원현황을 가져오지 못했습니다. 다시 조회해 주세요.',
        });
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(result.total / organizerApplicationPageSize));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(result);
        setCheckedAt(Date.now());
        setError('');
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof AdminRequestError && failure.status === 403) {
          setData(undefined);
          setError('모집 담당 권한이 필요합니다.');
        } else {
          setError('지원현황을 가져오지 못했습니다. 다시 조회해 주세요.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setBusy(false);
          const now = Date.now();
          const next = (Math.floor((now - refreshDelayMs) / hourMs) + 1) * hourMs + refreshDelayMs;
          timer = setTimeout(load, next - now);
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [page, refresh]);

  const warning = data ? syncMessage(data, checkedAt) : '';
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / organizerApplicationPageSize));

  return (
    <section className={adminStyles.card} aria-labelledby="organizer-applications-heading" aria-busy={busy}>
      <div className={adminStyles.cardHeading}>
        <h2 id="organizer-applications-heading">운영진 지원현황</h2>
        <p>응답 시트의 지원자 명단을 매시 정각에 동기화합니다.</p>
      </div>
      <div className={styles.summary}>
        <div>
          <p>전체 접수</p>
          <strong>{data?.syncedAt ? number.format(data.total) + '건' : '—'}</strong>
        </div>
        <button type="button" disabled={busy} onClick={() => setRefresh((previous) => previous + 1)}>
          다시 조회
        </button>
      </div>
      {error && (
        <p role="alert" className={adminStyles.error}>
          {error}
        </p>
      )}
      {warning && (
        <p role="status" className={adminStyles.muted}>
          {warning}
          {data?.attemptedAt && data.attemptedSlot !== data.successfulSlot && (
            <>
              {' '}
              마지막 시도 <DateTime value={data.attemptedAt} />
            </>
          )}
        </p>
      )}
      {data?.syncedAt && (
        <p className={adminStyles.muted}>
          마지막 동기화 <DateTime value={data.syncedAt} />
        </p>
      )}
      {data?.positions.length ? (
        <dl className={styles.breakdown} aria-label="지원 분야별 접수">
          {data.positions.map(({ position, count }) => (
            <div key={JSON.stringify(position)}>
              <dt>{position ?? '분야 미입력'}</dt>
              <dd>{number.format(count)}건</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {data?.syncedAt && (
        <div className={styles.history}>
          <h3>지원자 명단</h3>
          {data.total ? (
            <div className={styles.historyScroll}>
              <table aria-label="운영진 지원자 명단">
                <thead>
                  <tr>
                    <th scope="col">이름</th>
                    <th scope="col">지원 분야</th>
                    <th scope="col">접수 시각</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.row}>
                      <td>{row.name ?? '미입력'}</td>
                      <td>{row.position ?? '미입력'}</td>
                      <td>
                        <DateTime value={row.submittedAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={adminStyles.empty}>접수된 지원서가 없습니다.</p>
          )}
          {pageCount > 1 && (
            <nav className={adminStyles.buttons} aria-label="지원자 명단 페이지">
              <button type="button" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>
                이전
              </button>
              <span>
                {page} / {pageCount}
              </span>
              <button type="button" disabled={busy || page >= pageCount} onClick={() => setPage(page + 1)}>
                다음
              </button>
            </nav>
          )}
        </div>
      )}
    </section>
  );
}
