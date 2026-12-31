'use client';

import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';

import type { SlackMeetingMember } from '@/lib/cms/regular-meeting-contract';
import {
  noticeTimeInSeoul,
  SLACK_CANCEL_BUFFER_MS,
  type SlackNotice,
  type WeeklyNoticeRequest,
  type WeeklyNoticeWorkspace,
  type WeeklyPeriod,
} from '@/lib/cms/slack-notice-contract';

import { EditorActionBar, editorStatuses } from './editor-action-bar';
import SlackChannelPicker from './slack-channel-picker';
import SlackMentionTextarea from './slack-mention-textarea';
import { formatPreviewMentions } from './slack-notice-mentions';
import { weeklyNoticeStatus } from './weekly-notice-status';

import styles from './styles.module.scss';
import editorStyles from './weekly-notices.module.scss';

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'short',
  timeStyle: 'short',
});

function renderInlineBold(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*|\*([^\s\n*](?:[^\n*]*?[^\s\n*])?)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const inner = (match[1] ?? match[2] ?? '').trim();
    if (inner) parts.push(<strong key={key++}>{inner}</strong>);
    else parts.push(match[0]);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function renderSlackPreviewBody(text: string): ReactNode {
  const lines = text.split('\n');
  return lines.map((line, index) => {
    const isQuote = line.startsWith('> ');
    const content = renderInlineBold(isQuote ? line.slice(2) : line);
    if (isQuote) {
      return (
        <span key={index} className={editorStyles.quoteLine}>
          {content}
        </span>
      );
    }
    return (
      <Fragment key={index}>
        {content}
        {index < lines.length - 1 ? '\n' : null}
      </Fragment>
    );
  });
}

export async function noticeResult<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message ?? '공지 요청을 처리하지 못했습니다.');
  }
  return response.json();
}

export default function SlackNoticeEditor<T extends SlackNotice>({
  cohort,
  target,
  notice,
  channels,
  members,
  period,
  defaultChannelId,
  busy,
  setBusy,
  onChange,
  onUnsavedChange,
  now,
}: {
  cohort: WeeklyNoticeWorkspace['cohorts'][number];
  target: { week: number } | { noticeId: string };
  notice?: T;
  channels: WeeklyNoticeWorkspace['channels'];
  members?: SlackMeetingMember[] | null;
  period?: WeeklyPeriod;
  defaultChannelId?: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onChange: (notice: T) => void;
  onUnsavedChange: (unsaved: boolean) => void;
  now: number;
}) {
  const week = 'week' in target ? target.week : undefined;
  const label = week === undefined ? '별도 공지' : `${week}주차 공지`;
  const endpoint = week === undefined ? '/api/admin/standalone-notices' : '/api/admin/weekly-notices';
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [channelId, setChannelId] = useState(notice?.channel_id ?? defaultChannelId ?? '');
  const [delivery, setDelivery] = useState<'send' | 'schedule'>('send');
  const [error, setError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const [editingSent, setEditingSent] = useState(false);
  const [pendingAction, setPendingAction] = useState<WeeklyNoticeRequest['action']>();
  const [scheduledLocal, setScheduledLocal] = useState('');
  const channel = channels?.find(({ id }) => id === channelId);
  const memberNames = useMemo(() => new Map((members ?? []).map((member) => [member.id, member.name])), [members]);
  const isSent = notice?.state === 'sent';
  const draftEditable = !notice || notice.state === 'draft' || notice.state === 'failed';
  const editable = draftEditable || (isSent && editingSent);
  const dirty =
    !notice || title.trim() !== notice.title || body.trim() !== notice.body || channelId !== notice.channel_id;
  const unsaved = notice ? dirty : Boolean(title || body || channelId !== (defaultChannelId ?? ''));
  const valid = Boolean(channel && title.trim() && body.trim());
  const channelChanged = Boolean(isSent && notice && channelId !== notice.channel_id);

  useEffect(() => onUnsavedChange(unsaved), [onUnsavedChange, unsaved]);

  async function mutate(action: WeeklyNoticeRequest['action']) {
    const key = { cohortId: cohort.id, ...target, revision: notice?.revision ?? 0 };
    const payload =
      action === 'save' || action === 'resend'
        ? { action, ...key, title, body, channelId }
        : action === 'update-sent'
          ? { action, ...key, title, body }
          : action === 'schedule'
            ? { action, ...key, scheduledLocal }
            : { action, ...key };
    setBusy(true);
    setPendingAction(action);
    setError('');
    setSavedMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const { notice: updated, error: failed } = await noticeResult<{ notice: T; error?: string }>(response);
      onChange(updated);
      if (action === 'save' || action === 'update-sent' || action === 'resend') {
        setTitle(updated.title);
        setBody(updated.body);
        setChannelId(updated.channel_id);
        setEditingSent(false);
        setSavedMessage(
          action === 'update-sent'
            ? '기존 Slack 메시지를 수정했습니다.'
            : action === 'resend'
              ? 'Slack에 새 메시지로 다시 발송했습니다.'
              : '초안을 저장했습니다.',
        );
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
    if (draftEditable && valid && dirty && !busy) void mutate('save');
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
            {cohort.ordinal}기 {label}
          </h2>
          {week !== undefined && (
            <p className={editorStyles.hint}>
              활동 기간 {period ? `${period.starts_on} ~ ${period.ends_on}` : '미설정'}
            </p>
          )}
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
                  placeholder={week === undefined ? '예: OT 장소 변경 안내' : '예: 1주차 킥오프 안내'}
                  maxLength={120}
                  required
                />
              </label>
              <label>
                <span className={editorStyles.fieldHeading}>
                  본문 <small>@ 멘션 · {body.length.toLocaleString('ko-KR')} / 2,800</small>
                </span>
                <SlackMentionTextarea
                  value={body}
                  editable={editable}
                  members={members}
                  maxLength={2800}
                  rows={4}
                  placeholder="일정, 준비물, 참여 링크 등을 입력하세요. (@ 입력으로 멘션 추가)"
                  onChange={setBody}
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
            {draftEditable && (
              <fieldset disabled={busy} className={editorStyles.deliveryFields}>
                <legend>발송 방법</legend>
                <div className={editorStyles.deliveryModes}>
                  <label>
                    <input
                      type="radio"
                      name="slack-notice-delivery"
                      checked={delivery === 'send'}
                      onChange={() => setDelivery('send')}
                    />{' '}
                    즉시 발송
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="slack-notice-delivery"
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
                <p>{title.trim() ? renderInlineBold(title.trim()) : '공지 제목'}</p>
                <div className={editorStyles.body} data-empty={!body.trim()}>
                  {body.trim()
                    ? renderSlackPreviewBody(formatPreviewMentions(body.trim(), memberNames))
                    : '입력한 본문이 여기에 표시됩니다.'}
                </div>
              </div>
            </div>
          </section>
        </div>
        <EditorActionBar
          className={editorStyles.deliveryActions}
          status={
            draftEditable
              ? busy
                ? editorStatuses.busy
                : unsaved
                  ? editorStatuses.dirty
                  : notice
                    ? { label: '발송 대기 중인 초안', tone: 'warning' }
                    : editorStatuses.fresh
              : isSent && editingSent
                ? busy
                  ? editorStatuses.busy
                  : { label: '발송된 공지 수정 중', tone: 'warning' }
                : undefined
          }
          extraStatus={
            editable && !valid ? (
              <p className={editorStyles.hint}>제목, 본문, 발송 채널을 입력해 주세요.</p>
            ) : isSent && editingSent && channelChanged ? (
              <p className={editorStyles.hint}>채널을 변경한 경우 새 메시지로 다시 발송해 주세요.</p>
            ) : undefined
          }
          feedback={
            error ? { message: error, error: true } : savedMessage && !dirty ? { message: savedMessage } : undefined
          }
        >
          {draftEditable ? (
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
          ) : isSent && editingSent ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (notice) {
                    setTitle(notice.title);
                    setBody(notice.body);
                    setChannelId(notice.channel_id);
                  }
                  setEditingSent(false);
                  setError('');
                }}
              >
                취소
              </button>
              <button
                type="button"
                disabled={busy || !valid || channelChanged || !notice?.slack_ts}
                onClick={() => {
                  if (channel && window.confirm(`#${channel.name}의 기존 Slack 메시지를 수정할까요?`))
                    void mutate('update-sent');
                }}
              >
                {pendingAction === 'update-sent' ? '수정 중…' : '기존 메시지 수정 반영'}
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !valid}
                onClick={() => {
                  if (channel && window.confirm(`#${channel.name}에 새 메시지로 다시 발송할까요?`))
                    void mutate('resend');
                }}
              >
                {pendingAction === 'resend' ? '재발송 중…' : '새 메시지로 다시 발송'}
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
              {notice?.state === 'sent' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingSent(true);
                    setError('');
                    setSavedMessage('');
                  }}
                >
                  수정 / 재발송
                </button>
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
