'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import type { WeeklyNotice, WeeklyNoticeWorkspace } from '@/lib/cms/slack-notice-contract';

import { adminHref } from './admin-route';
import SlackNoticeEditor, { noticeResult } from './slack-notice-editor';
import { useNoticeClock, useWeeklyNoticeReceipt } from './use-slack-notice-receipt';
import { useUnsavedChanges } from './use-unsaved-changes';
import { weeklyNoticeStatus } from './weekly-notice-status';

import styles from './styles.module.scss';
import editorStyles from './weekly-notices.module.scss';

const endpoint = '/api/admin/weekly-notices';

export default function WeeklyNoticesPanel({
  cohortId,
  initialWeek,
  initialWorkspace,
}: {
  cohortId?: number;
  initialWeek?: number;
  initialWorkspace?: WeeklyNoticeWorkspace;
}) {
  const [workspace, setWorkspace] = useState<WeeklyNoticeWorkspace | undefined>(initialWorkspace);
  const [chosenWeek, setChosenWeek] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useUnsavedChanges(unsaved);

  useEffect(() => {
    if (!cohortId || (refresh === 0 && initialWorkspace !== undefined)) return;
    const aborter = new AbortController();
    fetch(`${endpoint}?cohort=${cohortId}`, { cache: 'no-store', signal: aborter.signal })
      .then(noticeResult<WeeklyNoticeWorkspace>)
      .then((view) => {
        if (!aborter.signal.aborted) {
          setWorkspace(view);
        }
      })
      .catch((cause: unknown) => {
        if (!aborter.signal.aborted)
          setError(cause instanceof Error ? cause.message : '주차 공지를 불러오지 못했습니다.');
      });
    return () => aborter.abort();
  }, [cohortId, refresh, initialWorkspace]);

  const cohort = workspace?.cohorts.find(({ id }) => id === cohortId);
  const periods = workspace?.periods ?? [];
  const notices = workspace?.notices ?? [];
  const now = useNoticeClock(notices.some(({ state }) => state === 'scheduled'));
  const periodsByWeek = new Map(periods.map((item) => [item.week, item]));
  const noticesByWeek = new Map(notices.map((item) => [item.week, item]));
  const visibleWeeks = [...new Set([...periodsByWeek.keys(), ...noticesByWeek.keys()])].sort(
    (left, right) => left - right,
  );
  const week = chosenWeek ?? initialWeek ?? visibleWeeks[0];
  const notice = week === undefined ? undefined : noticesByWeek.get(week);
  const updateReceipt = useCallback((confirmed: WeeklyNotice) => {
    setWorkspace((current) => {
      if (!current) return current;
      return {
        ...current,
        notices: current.notices.map((item) =>
          item.cohort_id === confirmed.cohort_id && item.week === confirmed.week && item.revision < confirmed.revision
            ? confirmed
            : item,
        ),
      };
    });
  }, []);
  useWeeklyNoticeReceipt(notice, now, updateReceipt);
  const otherWeeks = Array.from({ length: 53 }, (_, index) => index).filter(
    (value) => !periodsByWeek.has(value) && !noticesByWeek.has(value),
  );
  const previousChannel = notices
    .filter((item) => week !== undefined && item.week < week && item.state === 'sent')
    .sort((left, right) => right.week - left.week)[0]?.channel_id;
  const defaultChannelId = workspace?.channels?.some(({ id }) => id === previousChannel) ? previousChannel : undefined;

  function confirmNavigation() {
    return !unsaved || window.confirm('저장하지 않은 공지 수정이 있습니다. 이동할까요?');
  }

  function chooseWeek(nextWeek: number) {
    if (nextWeek !== week && confirmNavigation()) {
      setUnsaved(false);
      setChosenWeek(nextWeek);
    }
  }

  return (
    <section className={editorStyles.workspace} aria-label="주차 공지 발송">
      {workspace && cohort && (
        <header className={editorStyles.toolbar}>
          <p className={editorStyles.hint}>
            {periods.length
              ? `${periods[0].starts_on.replaceAll('-', '.')} ~ ${periods.at(-1)?.ends_on.replaceAll('-', '.')} · ${periods.length}주`
              : '활동 기간 미설정'}
          </p>
          <span className={styles.pill} data-tone={workspace.channels?.length ? 'success' : 'warning'}>
            {workspace.channels?.length
              ? 'Slack 연결됨'
              : workspace.channels === null
                ? 'Slack 채널 확인 필요'
                : 'Slack 채널 초대 필요'}
          </span>
          <Link
            className={styles.secondary}
            href={adminHref({ section: 'cohorts', tab: 'activity', cohortNumber: cohort.ordinal })}
          >
            활동 주차 관리 →
          </Link>
        </header>
      )}
      {error ? (
        <div className={editorStyles.loadError}>
          <p role="alert" className={styles.error}>
            {error}
          </p>
          <button
            type="button"
            onClick={() => {
              setError('');
              setRefresh((current) => current + 1);
            }}
          >
            다시 시도
          </button>
        </div>
      ) : !cohortId ? (
        <p>등록된 기수가 없습니다.</p>
      ) : !workspace ? (
        <p role="status">주차 공지를 불러오는 중입니다.</p>
      ) : cohort ? (
        <>
          <div className={editorStyles.workspaceColumns}>
            <nav className={editorStyles.weekNavigator} aria-label="주차별 공지 현황">
              {!visibleWeeks.length && <p className={editorStyles.hint}>등록된 활동 주차와 공지가 없습니다.</p>}
              <ul className={editorStyles.weekList}>
                {visibleWeeks.map((value) => {
                  const dates = periodsByWeek.get(value);
                  const status = weeklyNoticeStatus(noticesByWeek.get(value), now);
                  return (
                    <li key={value}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-current={value === week ? 'true' : undefined}
                        onClick={() => chooseWeek(value)}
                      >
                        <strong>{value}주차</strong>
                        <span className={`${styles.pill} ${editorStyles.weekStatus}`} data-tone={status.tone}>
                          {status.label}
                        </span>
                        {dates && (
                          <small>
                            {dates.starts_on.slice(5).replace('-', '.')} ~ {dates.ends_on.slice(5).replace('-', '.')}
                          </small>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {otherWeeks.length > 0 && (
                <label className={editorStyles.otherWeeks}>
                  추가 주차
                  <select
                    value={week !== undefined && otherWeeks.includes(week) ? week : ''}
                    disabled={busy}
                    onChange={(event) => chooseWeek(Number(event.target.value))}
                  >
                    <option value="" disabled>
                      주차 선택
                    </option>
                    {otherWeeks.map((value) => (
                      <option key={value} value={value}>
                        {value}주차
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </nav>
            {week === undefined ? (
              <p className={styles.card}>추가 주차를 선택해 공지를 작성할 수 있습니다.</p>
            ) : (
              <SlackNoticeEditor
                key={`${cohort.id}:${week}`}
                cohort={cohort}
                target={{ week }}
                notice={notice}
                channels={workspace.channels}
                members={workspace.members}
                period={periodsByWeek.get(week)}
                defaultChannelId={defaultChannelId}
                busy={busy}
                setBusy={setBusy}
                onUnsavedChange={setUnsaved}
                now={now}
                onChange={(updated) =>
                  setWorkspace((current) =>
                    current
                      ? {
                          ...current,
                          notices: [...current.notices.filter((item) => item.week !== updated.week), updated],
                        }
                      : current,
                  )
                }
              />
            )}
          </div>
        </>
      ) : (
        <p>기수를 먼저 등록해 주세요.</p>
      )}
    </section>
  );
}
