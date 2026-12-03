'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';

import {
  noticeTimeInSeoul,
  SLACK_CANCEL_BUFFER_MS,
  type WeeklyNotice,
  type WeeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
  type WeeklyPeriod,
} from '@/lib/cms/weekly-slack-notices-contract';

import { useUnsavedChanges } from './use-unsaved-changes';
import WeeklyNoticeChannelPicker from './weekly-notice-channel-picker';

import styles from './styles.module.scss';
import editorStyles from './weekly-notices.module.scss';

const endpoint = '/api/admin/weekly-notices';
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'short',
  timeStyle: 'short',
});
const states = {
  draft: '초안',
  sending: '발송 중 · 오래 걸리면 Slack에서 확인',
  sent: '발송 완료',
  failed: '발송 실패 · 다시 발송할 수 있음',
  unknown: '결과 확인 필요 · Slack에서 확인',
  scheduled: '예약 완료',
  scheduling: '예약 중 · 오래 걸리면 Slack에서 확인',
  cancelling: '예약 취소 확인 중',
};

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
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (scheduledAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [scheduledAt]);
  const pastReservation = scheduledAt !== null && scheduledAt <= now;
  const canCancel = scheduledAt !== null && scheduledAt - now > SLACK_CANCEL_BUFFER_MS;
  const scheduledTime = scheduledLocal ? noticeTimeInSeoul(scheduledLocal) : NaN;
  const ready = !busy && editable && !dirty && valid;
  const status = notice
    ? notice.state === 'scheduled' && pastReservation
      ? '예약 시각 지남 · Slack에서 발송 확인'
      : states[notice.state]
    : '작성 전';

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
        <span className={editorStyles.status} data-state={notice?.state} role="status">
          {status}
        </span>
      </header>
      <form className={editorStyles.form} onSubmit={save}>
        <div className={editorStyles.columns}>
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
                rows={6}
                required
              />
            </label>
            <WeeklyNoticeChannelPicker
              channels={channels}
              channelId={channelId}
              disabled={!editable || busy}
              inherited={!notice && Boolean(defaultChannelId) && channelId === defaultChannelId}
              onSelect={setChannelId}
            />
          </fieldset>
          <section className={editorStyles.preview} aria-label="Slack 메시지 미리보기">
            <div className={editorStyles.previewHeading}>
              <h3>Slack 미리보기</h3>
              <span>{channel ? `#${channel.name}` : '채널 미선택'}</span>
            </div>
            <div className={editorStyles.message}>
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
        <div className={editorStyles.delivery}>
          {editable ? (
            <>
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
              <div className={editorStyles.actions}>
                <p className={editorStyles.hint} role="status">
                  {!valid
                    ? '제목, 본문, 발송 채널을 입력해 주세요.'
                    : dirty
                      ? '초안을 저장하면 발송할 수 있습니다.'
                      : saved
                        ? '초안을 저장했습니다.'
                        : '저장된 공지를 발송할 수 있습니다.'}
                </p>
                <div className={editorStyles.actionButtons}>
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
                </div>
              </div>
            </>
          ) : (
            <div className={editorStyles.actions}>
              {scheduledAt !== null && <p>예약 발송 · {dateFormat.format(scheduledAt)} KST</p>}
              {notice?.sent_at && <p>발송 완료 · {dateFormat.format(new Date(notice.sent_at))} KST</p>}
              {notice?.state === 'scheduled' && !pastReservation && (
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
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </div>
      </form>
    </article>
  );
}

export default function WeeklyNoticesPanel({ initialCohortId = 0 }: { initialCohortId?: number }) {
  const [workspace, setWorkspace] = useState<WeeklyNoticeWorkspace>();
  const [selected, setSelected] = useState(initialCohortId);
  const [cohorts, setCohorts] = useState<WeeklyNoticeWorkspace['cohorts']>([]);
  const [week, setWeek] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useUnsavedChanges(unsaved);

  useEffect(() => {
    const aborter = new AbortController();
    fetch(`${endpoint}?cohort=${selected}`, { cache: 'no-store', signal: aborter.signal })
      .then(result<WeeklyNoticeWorkspace>)
      .then((view) => {
        if (!aborter.signal.aborted) {
          setCohorts(view.cohorts);
          setWorkspace(view);
        }
      })
      .catch((cause: unknown) => {
        if (!aborter.signal.aborted)
          setError(cause instanceof Error ? cause.message : '주차 공지를 불러오지 못했습니다.');
      });
    return () => aborter.abort();
  }, [selected, refresh]);

  const cohort = cohorts.find(({ id }) => id === selected) ?? cohorts[0];
  const periods = workspace?.periods ?? [];
  const notices = workspace?.notices ?? [];
  const periodsByWeek = new Map(periods.map((item) => [item.week, item]));
  const noticesByWeek = new Map(notices.map((item) => [item.week, item]));
  const notice = noticesByWeek.get(week);
  const visibleWeeks = [
    ...new Set([
      ...(periods.length ? periods.map((item) => item.week) : Array.from({ length: 8 }, (_, index) => index + 1)),
      ...notices.map((item) => item.week),
      week,
    ]),
  ].sort((left, right) => left - right);
  const otherWeeks = Array.from({ length: 52 }, (_, index) => index + 1).filter(
    (value) => !visibleWeeks.includes(value),
  );
  const previousChannel = [...notices]
    .sort((left, right) => right.week - left.week)
    .find((item) => item.week < week && item.state === 'sent')?.channel_id;
  const defaultChannelId = workspace?.channels?.some(({ id }) => id === previousChannel) ? previousChannel : undefined;

  function confirmNavigation() {
    return !unsaved || window.confirm('저장하지 않은 공지 수정이 있습니다. 이동할까요?');
  }

  function chooseWeek(nextWeek: number) {
    if (nextWeek !== week && confirmNavigation()) {
      setUnsaved(false);
      setWeek(nextWeek);
    }
  }

  return (
    <section className={editorStyles.workspace}>
      <header className={editorStyles.toolbar}>
        <div>
          <h1>주차 공지</h1>
          <label className={editorStyles.cohort}>
            기수
            <select
              value={cohort?.id ?? ''}
              disabled={!cohorts.length || busy}
              onChange={(event) => {
                if (!confirmNavigation()) return;
                setUnsaved(false);
                setError('');
                setWorkspace(undefined);
                setSelected(Number(event.target.value));
                setWeek(1);
              }}
            >
              <option value="" disabled>
                기수 선택
              </option>
              {cohorts.map(({ id, ordinal }) => (
                <option key={id} value={id}>
                  {ordinal}기
                </option>
              ))}
            </select>
          </label>
        </div>
        {workspace && cohort && (
          <div className={editorStyles.periodSummary}>
            <p className={editorStyles.hint}>
              {periods.length
                ? `${periods[0].starts_on.replaceAll('-', '.')} ~ ${periods.at(-1)?.ends_on.replaceAll('-', '.')} · ${periods.length}주`
                : '활동 기간 미설정'}
            </p>
            <Link className={styles.primary} href={`/admin?section=cohorts&cohort=${cohort.id}`}>
              기수 일정 관리
            </Link>
          </div>
        )}
      </header>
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
      ) : !workspace ? (
        <p role="status">주차 공지를 불러오는 중입니다.</p>
      ) : cohort ? (
        <>
          <div className={editorStyles.workspaceColumns}>
            <nav className={editorStyles.weekNavigator} aria-label="주차별 공지 현황">
              <ul className={editorStyles.weekList}>
                {visibleWeeks.map((value) => {
                  const dates = periodsByWeek.get(value);
                  const item = noticesByWeek.get(value);
                  return (
                    <li key={value}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-current={value === week ? 'true' : undefined}
                        onClick={() => chooseWeek(value)}
                      >
                        <strong>{value}주차</strong>
                        <span className={editorStyles.status} data-state={item?.state}>
                          {item ? states[item.state].split(' · ')[0] : '작성 전'}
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
                  다른 주차
                  <select value="" disabled={busy} onChange={(event) => chooseWeek(Number(event.target.value))}>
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
              onChange={(updated) =>
                setWorkspace({
                  ...workspace,
                  notices: [...workspace.notices.filter((item) => item.week !== updated.week), updated],
                })
              }
            />
          </div>
        </>
      ) : (
        <p>기수를 먼저 등록해 주세요.</p>
      )}
    </section>
  );
}
