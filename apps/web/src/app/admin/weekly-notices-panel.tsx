'use client';

import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';

import {
  noticeTimeInSeoul,
  SLACK_CANCEL_BUFFER_MS,
  type WeeklyNotice,
  type WeeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
  type WeeklyPeriod,
} from '@/lib/cms/weekly-slack-notices-contract';

import { adminHref } from './admin-route';
import { EditorActionBar, editorStatuses } from './editor-action-bar';
import SlackChannelPicker from './slack-channel-picker';
import { useUnsavedChanges } from './use-unsaved-changes';
import { useWeeklyNoticeReceipt } from './use-weekly-notice-receipt';
import { weeklyNoticeStatus } from './weekly-notice-status';
import { useNoticeClock } from './weekly-notice-status-badge';

import styles from './styles.module.scss';
import editorStyles from './weekly-notices.module.scss';

const endpoint = '/api/admin/weekly-notices';
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'short',
  timeStyle: 'short',
});
async function result<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message ?? '주차 공지 요청을 처리하지 못했습니다.');
  }
  return response.json();
}

function NoticeEditor({
  cohort,
  week,
  notice,
  channels,
  period,
  defaultChannelId,
  busy,
  setBusy,
  onChange,
  onUnsavedChange,
  now,
}: {
  cohort: WeeklyNoticeWorkspace['cohorts'][number];
  week: number;
  notice?: WeeklyNotice;
  channels: WeeklyNoticeWorkspace['channels'];
  period?: WeeklyPeriod;
  defaultChannelId?: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onChange: (notice: WeeklyNotice) => void;
  onUnsavedChange: (unsaved: boolean) => void;
  now: number;
}) {
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [channelId, setChannelId] = useState(notice?.channel_id ?? defaultChannelId ?? '');
  const [delivery, setDelivery] = useState<'send' | 'schedule'>('send');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pendingAction, setPendingAction] = useState<WeeklyNoticeRequest['action']>();
  const [scheduledLocal, setScheduledLocal] = useState('');
  const channel = channels?.find(({ id }) => id === channelId);
  const editable = !notice || notice.state === 'draft' || notice.state === 'failed';
  const dirty =
    !notice || title.trim() !== notice.title || body.trim() !== notice.body || channelId !== notice.channel_id;
  const unsaved = notice ? dirty : Boolean(title || body || channelId !== (defaultChannelId ?? ''));
  const valid = Boolean(channel && title.trim() && body.trim());

  useEffect(() => onUnsavedChange(unsaved), [onUnsavedChange, unsaved]);

  async function mutate(action: WeeklyNoticeRequest['action']) {
    const key = { cohortId: cohort.id, week, revision: notice?.revision ?? 0 };
    const payload: WeeklyNoticeRequest =
      action === 'save'
        ? { action, ...key, title, body, channelId }
        : action === 'schedule'
          ? { action, ...key, scheduledLocal }
          : { action, ...key };
    setBusy(true);
    setPendingAction(action);
    setError('');
    setSaved(false);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const { notice: updated, error: failed } = await result<{ notice: WeeklyNotice; error?: string }>(response);
      onChange(updated);
      if (action === 'save') {
        setTitle(updated.title);
        setBody(updated.body);
        setSaved(true);
      }
      if (failed) setError(failed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했습니다.');
    } finally {
      setPendingAction(undefined);
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editable && valid && dirty && !busy) void mutate('save');
  }

  const scheduledAt = notice?.scheduled_at ? Date.parse(notice.scheduled_at) : null;
  const pastReservation = scheduledAt !== null && scheduledAt <= now;
  const hasReservationTime = scheduledAt !== null && Number.isFinite(scheduledAt);
  const canCancel = hasReservationTime && scheduledAt - now > SLACK_CANCEL_BUFFER_MS;
  const scheduledTime = scheduledLocal ? noticeTimeInSeoul(scheduledLocal) : NaN;
  const ready = !busy && editable && !dirty && valid;
  const status = weeklyNoticeStatus(notice, now);

  function publish() {
    if (!ready || !channel) return;
    if (delivery === 'schedule' && !(scheduledTime > Date.now())) {
      setError('현재 이후의 한국시간을 선택해 주세요.');
      return;
    }
    const when = delivery === 'schedule' ? dateFormat.format(scheduledTime) + ' KST에' : '지금';
    if (window.confirm(`#${channel.name}에 ${when} 공지를 발송할까요?`)) void mutate(delivery);
  }

  return (
    <article className={`${styles.card} ${styles.weeklyNoticeCard} ${editorStyles.editor}`}>
      <header className={editorStyles.heading}>
        <div>
          <h2>
            {cohort.ordinal}기 {week}주차 공지
          </h2>
          <p className={editorStyles.hint}>활동 기간 {period ? `${period.starts_on} ~ ${period.ends_on}` : '미설정'}</p>
        </div>
        <span className={styles.pill} data-tone={status.tone} role="status">
          {status.label}
        </span>
      </header>
      <form className={editorStyles.form} onSubmit={save}>
        <div className={`${editorStyles.columns} ${styles.editorBody}`}>
          <div className={editorStyles.compose}>
            <fieldset className={editorStyles.fields} disabled={busy || !editable} aria-label="공지 내용">
              <label>
                제목
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="예: 1주차 킥오프 안내"
                  maxLength={120}
                  required
                />
              </label>
              <label>
                <span className={editorStyles.fieldHeading}>
                  본문 <small>{body.length.toLocaleString('ko-KR')} / 2,800</small>
                </span>
                <textarea
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder="일정, 준비물, 참여 링크 등을 입력하세요."
                  maxLength={2800}
                  rows={4}
                  required
                />
              </label>
              <SlackChannelPicker
                channels={channels}
                channelId={channelId}
                disabled={!editable || busy}
                inherited={!notice && Boolean(defaultChannelId) && channelId === defaultChannelId}
                onSelect={setChannelId}
              />
            </fieldset>
            {editable && (
              <fieldset disabled={busy} className={editorStyles.deliveryFields}>
                <legend>발송 방법</legend>
                <div className={editorStyles.deliveryModes}>
                  <label>
                    <input
                      type="radio"
                      name="weekly-notice-delivery"
                      checked={delivery === 'send'}
                      onChange={() => setDelivery('send')}
                    />{' '}
                    즉시 발송
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="weekly-notice-delivery"
                      checked={delivery === 'schedule'}
                      onChange={() => setDelivery('schedule')}
                    />{' '}
                    예약 발송
                  </label>
                </div>
                {delivery === 'schedule' && (
                  <label className={editorStyles.schedule}>
                    발송 날짜·시간 (KST)
                    <input
                      type="datetime-local"
                      value={scheduledLocal}
                      onChange={(event) => setScheduledLocal(event.target.value)}
                    />
                  </label>
                )}
              </fieldset>
            )}
          </div>
          <section className={editorStyles.preview} aria-label="Slack 메시지 미리보기">
            <div className={editorStyles.previewHeading}>
              <h3>Slack 미리보기</h3>
              <span>{channel ? `#${channel.name}` : '채널 미선택'}</span>
            </div>
            <div className={editorStyles.message} tabIndex={0}>
              <strong>
                디디 <small>앱</small>
              </strong>
              <div>
                <p>
                  DND {cohort.ordinal}기 · {week}주차 공지
                </p>
                {period && (
                  <p>
                    활동 기간 {period.starts_on} ~ {period.ends_on} (KST)
                  </p>
                )}
                <p>{title.trim() || '공지 제목'}</p>
                <p className={editorStyles.body} data-empty={!body.trim()}>
                  {body.trim() || '입력한 본문이 여기에 표시됩니다.'}
                </p>
              </div>
            </div>
          </section>
        </div>
        <EditorActionBar
          className={editorStyles.deliveryActions}
          status={
            editable
              ? busy
                ? editorStatuses.busy
                : unsaved
                  ? editorStatuses.dirty
                  : notice
                    ? { label: '발송 대기 중인 초안', tone: 'warning' }
                    : editorStatuses.fresh
              : undefined
          }
          extraStatus={
            editable && !valid ? <p className={editorStyles.hint}>제목, 본문, 발송 채널을 입력해 주세요.</p> : undefined
          }
          feedback={
            error ? { message: error, error: true } : saved && !dirty ? { message: '초안을 저장했습니다.' } : undefined
          }
        >
          {editable ? (
            <>
              <button type="submit" disabled={busy || !dirty || !valid}>
                {pendingAction === 'save' ? '저장 중…' : '초안 저장'}
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={!ready || (delivery === 'schedule' && !scheduledLocal)}
                onClick={publish}
              >
                {pendingAction === 'send' || pendingAction === 'schedule'
                  ? '처리 중…'
                  : delivery === 'schedule'
                    ? '발송 예약'
                    : notice?.state === 'failed'
                      ? 'Slack 다시 발송'
                      : 'Slack에 발송'}
              </button>
            </>
          ) : (
            <div className={editorStyles.actions}>
              {pastReservation && scheduledAt !== null && <p>예약 시각 · {dateFormat.format(scheduledAt)} KST</p>}
              {notice?.state === 'sent' && notice.sent_at && (
                <p>발송 완료 · {dateFormat.format(new Date(notice.sent_at))} KST</p>
              )}
              {notice?.state === 'scheduled' && hasReservationTime && !pastReservation && (
                <>
                  {!canCancel && (
                    <p className={editorStyles.hint}>발송까지 5분 이하로 남아 예약을 취소할 수 없습니다.</p>
                  )}
                  <button
                    type="button"
                    disabled={busy || !channel || !canCancel}
                    onClick={() => {
                      if (window.confirm('Slack 예약을 취소할까요?')) void mutate('cancel');
                    }}
                  >
                    {pendingAction === 'cancel' ? '취소 중…' : '예약 취소'}
                  </button>
                </>
              )}
              {notice?.state === 'sent' && notice.slack_ts && (
                <a
                  href={`https://slack.com/archives/${notice.channel_id}/p${notice.slack_ts.replace('.', '')}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Slack 메시지 보기 ↗
                </a>
              )}
            </div>
          )}
        </EditorActionBar>
      </form>
    </article>
  );
}

export default function WeeklyNoticesPanel({ cohortId, initialWeek }: { cohortId?: number; initialWeek?: number }) {
  const [workspace, setWorkspace] = useState<WeeklyNoticeWorkspace>();
  const [chosenWeek, setChosenWeek] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useUnsavedChanges(unsaved);

  useEffect(() => {
    if (!cohortId) return;
    const aborter = new AbortController();
    fetch(`${endpoint}?cohort=${cohortId}`, { cache: 'no-store', signal: aborter.signal })
      .then(result<WeeklyNoticeWorkspace>)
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
  }, [cohortId, refresh]);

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
  const otherWeeks = Array.from({ length: 52 }, (_, index) => index + 1).filter(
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
              <NoticeEditor
                key={`${cohort.id}:${week}`}
                cohort={cohort}
                week={week}
                notice={notice}
                channels={workspace.channels}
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
