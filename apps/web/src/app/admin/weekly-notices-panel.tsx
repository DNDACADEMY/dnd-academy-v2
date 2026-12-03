'use client';

import { type FormEvent, useEffect, useState } from 'react';

import {
  SLACK_CANCEL_BUFFER_MS,
  type WeeklyNotice,
  type WeeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
  type WeeklyPeriod,
} from '@/lib/cms/weekly-slack-notices-contract';

import CohortWeekPeriodsEditor from './cohort-week-periods-editor';

import styles from './styles.module.scss';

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
  busy,
  setBusy,
  onChange,
}: {
  cohort: WeeklyNoticeWorkspace['cohorts'][number];
  week: number;
  notice?: WeeklyNotice;
  channels: WeeklyNoticeWorkspace['channels'];
  period?: WeeklyPeriod;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onChange: (notice: WeeklyNotice) => void;
}) {
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [channelId, setChannelId] = useState(notice?.channel_id ?? '');
  const [keyword, setKeyword] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const channel = channels?.find(({ id }) => id === channelId);
  const editable = !notice || notice.state === 'draft' || notice.state === 'failed';
  const dirty =
    !notice || title.trim() !== notice.title || body.trim() !== notice.body || channelId !== notice.channel_id;
  const query = keyword.trim().replace(/^#/, '').toLowerCase();

  async function mutate(action: WeeklyNoticeRequest['action']) {
    const key = { cohortId: cohort.id, week, revision: notice?.revision ?? 0 };
    const payload: WeeklyNoticeRequest =
      action === 'save'
        ? { action, ...key, title, body, channelId }
        : action === 'schedule'
          ? { action, ...key, scheduledLocal }
          : { action, ...key };
    setBusy(true);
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
      setSaved(action === 'save');
      if (failed) setError(failed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editable && channel && dirty && !busy) void mutate('save');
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
  const ready = !busy && editable && !dirty && Boolean(channel);
  return (
    <div className={styles.card}>
      <div className={styles.cardHeading}>
        <div>
          <h2>
            {cohort.ordinal}기 {week}주차
          </h2>
          <p aria-live="polite">
            {notice?.state === 'scheduled' && pastReservation
              ? '예약 시각 지남 · Slack에서 발송 확인'
              : notice
                ? states[notice.state]
                : '작성 전'}
            {notice?.sent_at ? ` · ${dateFormat.format(new Date(notice.sent_at))} KST` : ''}
          </p>
          {period && (
            <p>
              활동 기간 · {period.starts_on} ~ {period.ends_on} (KST)
            </p>
          )}
          {scheduledAt !== null && <p>예약 발송 · {dateFormat.format(scheduledAt)} KST</p>}
        </div>
      </div>
      {channels === null && <p className={styles.muted}>디디의 Slack 채널 목록을 불러오지 못했습니다.</p>}
      <form className={styles.form} onSubmit={save}>
        <fieldset className={styles.fields} disabled={busy || !editable}>
          <label>
            Slack 채널 검색
            <input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="#채널 이름" />
          </label>
          <label>
            발송 채널
            <select value={channelId} onChange={(event) => setChannelId(event.target.value)} required>
              <option value="">채널 선택</option>
              {channelId && !channel && <option value={channelId}>이전에 선택한 채널 · 접근 불가</option>}
              {channels
                ?.filter(({ id, name }) => id === channelId || name.toLowerCase().includes(query))
                .map(({ id, name, isPrivate }) => (
                  <option key={id} value={id}>
                    #{name}
                    {isPrivate ? ' · 비공개' : ''}
                  </option>
                ))}
            </select>
          </label>
          <label>
            제목
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required />
          </label>
          <label>
            본문
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              maxLength={2800}
              rows={8}
              required
            />
          </label>
        </fieldset>
        <details className={styles.card}>
          <summary>Slack 메시지 미리보기</summary>
          <p>
            <strong>
              DND {cohort.ordinal}기 · {week}주차 공지
            </strong>
          </p>
          {period && (
            <p>
              활동 기간 {period.starts_on} ~ {period.ends_on} (KST)
            </p>
          )}
          <p>{title}</p>
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body}</p>
        </details>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {saved && <p role="status">초안을 저장했습니다.</p>}
        <div className={styles.buttons}>
          <button type="submit" disabled={busy || !editable || !dirty || !channel}>
            초안 저장
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              if (channel && window.confirm(`저장한 공지를 #${channel.name}에 발송할까요?`)) void mutate('send');
            }}
          >
            {notice?.state === 'failed' ? 'Slack 다시 발송' : 'Slack 발송'}
          </button>
          {notice?.state === 'scheduled' && !pastReservation && (
            <button
              type="button"
              className={styles.quiet}
              disabled={busy || !channel || !canCancel}
              onClick={() => {
                if (window.confirm('Slack 예약을 취소할까요?')) void mutate('cancel');
              }}
            >
              예약 취소
            </button>
          )}
          {notice?.state === 'scheduled' && !pastReservation && !canCancel && (
            <p className={styles.muted}>발송까지 5분 이하로 남아 예약을 취소할 수 없습니다.</p>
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
        {editable && (
          <div className={styles.buttons}>
            <label>
              예약 발송 날짜·시간 (KST)
              <input
                type="datetime-local"
                value={scheduledLocal}
                onChange={(event) => setScheduledLocal(event.target.value)}
                disabled={busy}
              />
            </label>
            <button
              type="button"
              disabled={!ready || !scheduledLocal}
              onClick={() => {
                if (
                  channel &&
                  window.confirm(`${scheduledLocal.replace('T', ' ')} KST에 #${channel.name} 채널로 발송할까요?`)
                ) {
                  void mutate('schedule');
                }
              }}
            >
              Slack 예약
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

export default function WeeklyNoticesPanel() {
  const [workspace, setWorkspace] = useState<WeeklyNoticeWorkspace>();
  const [selected, setSelected] = useState(0);
  const [week, setWeek] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const aborter = new AbortController();
    fetch(`${endpoint}?cohort=${selected}`, { cache: 'no-store', signal: aborter.signal })
      .then(result<WeeklyNoticeWorkspace>)
      .then((view) => {
        if (!aborter.signal.aborted) setWorkspace(view);
      })
      .catch((cause: unknown) => {
        if (!aborter.signal.aborted)
          setError(cause instanceof Error ? cause.message : '주차 공지를 불러오지 못했습니다.');
      });
    return () => aborter.abort();
  }, [selected, refresh]);

  const cohort = workspace?.cohorts.find(({ id }) => id === selected) ?? workspace?.cohorts[0];
  const notice = workspace?.notices.find((item) => item.week === week);
  const period = workspace?.periods.find((item) => item.week === week);
  const startsByWeek = new Map(workspace?.periods.map(({ week, starts_on }) => [week, starts_on.slice(5)]));

  async function savePeriods(periods: WeeklyPeriod[]) {
    if (!cohort || !workspace) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save-periods', cohortId: cohort.id, expected: workspace.periods, periods }),
      });
      const updated = await result<{ periods: WeeklyPeriod[] }>(response);
      setWorkspace({ ...workspace, periods: updated.periods });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel}>
      <h1>주차 공지</h1>
      <div className={styles.buttons}>
        <label>
          기수
          <select
            value={cohort?.id ?? ''}
            disabled={!workspace || busy}
            onChange={(event) => {
              setError('');
              setWorkspace(undefined);
              setSelected(Number(event.target.value));
              setWeek(1);
            }}
          >
            <option value="" disabled>
              기수 선택
            </option>
            {workspace?.cohorts.map(({ id, ordinal }) => (
              <option key={id} value={id}>
                {ordinal}기
              </option>
            ))}
          </select>
        </label>
        <label>
          주차
          <select value={week} disabled={busy} onChange={(event) => setWeek(Number(event.target.value))}>
            {Array.from({ length: 52 }, (_, index) => index + 1).map((value) => (
              <option key={value} value={value}>
                {value}주차
                {startsByWeek.has(value) ? ` · ${startsByWeek.get(value)}` : ''}
                {workspace?.notices.some((item) => item.week === value) ? ' · 공지 있음' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.quiet}
          disabled={busy}
          onClick={() => {
            setError('');
            setWorkspace(undefined);
            setRefresh(refresh + 1);
          }}
        >
          다시 조회
        </button>
      </div>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : !workspace ? (
        <p role="status">주차 공지를 불러오는 중입니다.</p>
      ) : cohort ? (
        <>
          <CohortWeekPeriodsEditor key={cohort.id} initial={workspace.periods} busy={busy} onSave={savePeriods} />
          <NoticeEditor
            key={`${cohort.id}:${week}`}
            cohort={cohort}
            week={week}
            notice={notice}
            channels={workspace.channels}
            period={period}
            busy={busy}
            setBusy={setBusy}
            onChange={(updated) =>
              setWorkspace({
                ...workspace,
                notices: [...workspace.notices.filter((item) => item.week !== updated.week), updated],
              })
            }
          />
        </>
      ) : (
        <p>기수를 먼저 등록해 주세요.</p>
      )}
    </section>
  );
}
