'use client';

import { type FormEvent, useEffect, useState } from 'react';

import {
  type SlackAdmissionRequest,
  type SlackAdmissionSetting,
  type SlackAdmissionView,
} from '@/lib/cms/slack-admissions-contract';
import type { SlackChannel } from '@/lib/cms/slack-channel-contract';

import SlackChannelPicker from './slack-channel-picker';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

const route = '/api/admin/admissions/slack-alerts';
const summaryLabel = '모집 요약 자동 알림';
const defaultSendAt = '18:10';
const deliveryStates = {
  pending: '발송 대기',
  sending: '발송 중',
  sent: '발송 완료',
  failed: '실패',
  unknown: 'Slack 확인 필요',
  cancelled: '취소',
};
const eventTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message ?? 'Slack 알림 요청을 처리하지 못했습니다.');
  return data;
}

function sendRequest<T>(input: SlackAdmissionRequest) {
  return fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    cache: 'no-store',
  }).then(readResponse<T>);
}

function SummaryForm({
  initial,
  channels,
  onSave,
}: {
  initial?: SlackAdmissionSetting;
  channels: SlackChannel[];
  onSave: (setting: SlackAdmissionSetting) => void;
}) {
  const [channelId, setChannelId] = useState(initial?.channelId ?? '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [sendAt, setSendAt] = useState(initial?.sendAt ?? defaultSendAt);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const canSend = channels.some(({ id }) => id === channelId);
  const canSave = Boolean(channelId && (!enabled || canSend));
  const dirty =
    channelId !== (saved?.channelId ?? '') ||
    enabled !== (saved?.enabled ?? false) ||
    sendAt !== (saved?.sendAt ?? defaultSendAt);
  useUnsavedChanges(dirty);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const test = button?.value === 'test';
    if (busy || (test ? !canSend : !canSave)) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      if (test) {
        await sendRequest({ action: 'test', channelId });
      } else {
        const setting: SlackAdmissionSetting = { channelId, enabled, rule: 'summary', sendAt };
        await sendRequest({ action: 'save', ...setting });
        setSaved(setting);
        onSave(setting);
      }
      setFeedback({
        error: false,
        message: test ? '선택한 Slack 채널에 테스트 메시지를 보냈습니다.' : '알림 설정을 저장했습니다.',
      });
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error ? error.message : 'Slack 요청이 실패했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby="slack-summary">
      <div className={styles.cardHeading}>
        <div>
          <h3 id="slack-summary">{summaryLabel}</h3>
          <p>모집 기간의 누적과 오늘 순증을 보냅니다. 시각을 바꿔 저장하면 오늘도 새 시각에 발송할 수 있습니다.</p>
        </div>
      </div>
      <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.fields} disabled={busy}>
          <SlackChannelPicker channels={channels} channelId={channelId} onSelect={setChannelId} disabled={busy} />
          <label>
            발송 시각 (KST)
            <input
              type="time"
              name="sendAt"
              value={sendAt}
              onChange={(event) => setSendAt(event.target.value)}
              required
            />
          </label>
          <label>
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> 알림 사용
          </label>
          <div className={styles.buttons}>
            <button type="submit" value="save" className={styles.primary} disabled={!canSave}>
              설정 저장
            </button>
            <button type="submit" value="test" formNoValidate disabled={!canSend}>
              테스트 발송
            </button>
          </div>
        </fieldset>
      </form>
      {feedback && (
        <p className={feedback.error ? styles.error : styles.status} role={feedback.error ? 'alert' : 'status'}>
          {feedback.message}
        </p>
      )}
    </section>
  );
}

export function SlackAdmissionsPanel({ initialView }: { initialView?: SlackAdmissionView }) {
  const [view, setView] = useState<SlackAdmissionView | undefined>(initialView);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (refresh === 0 && initialView !== undefined) return;
    const controller = new AbortController();
    void fetch(route, { cache: 'no-store', signal: controller.signal })
      .then(readResponse<SlackAdmissionView>)
      .then((next) => {
        if (!controller.signal.aborted) setView(next);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Slack 설정 조회 실패');
      });
    return () => controller.abort();
  }, [refresh, initialView]);

  const deliveries = view?.deliveries.filter(({ event }) => event === 'summary') ?? [];

  return (
    <div className={styles.slackAlerts}>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <div>
            <h2>Slack 연결</h2>
            {view && (
              <p>
                <span
                  className={styles.pill}
                  data-tone={view.connection === 'ready' && view.channels.length ? 'success' : 'warning'}
                >
                  {view.connection === 'unconfigured'
                    ? 'Slack 봇 연결 필요'
                    : view.connection === 'unavailable'
                      ? 'Slack 채널 확인 필요'
                      : view.channels.length
                        ? 'Slack 연결됨'
                        : 'Slack 채널 초대 필요'}
                </span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setError('');
              setRefresh((version) => version + 1);
            }}
          >
            채널 새로고침
          </button>
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!view && !error && <p role="status">Slack 알림을 불러오는 중입니다.</p>}
        {view?.connection === 'unavailable' && (
          <p role="status">Slack 채널을 불러오지 못했습니다. 봇 권한과 연결을 확인해 주세요.</p>
        )}
      </section>
      {view && (
        <>
          <SummaryForm
            initial={view.rules.find((entry) => entry.rule === 'summary')}
            channels={view.channels}
            onSave={(setting) => setView((previous) => (previous ? { ...previous, rules: [setting] } : previous))}
          />
          <section className={styles.card}>
            <div className={styles.cardHeading}>
              <h3>최근 자동 발송</h3>
            </div>
            {deliveries.length ? (
              <ul className={styles.cohortList}>
                {deliveries.map((delivery) => (
                  <li key={delivery.id}>
                    <div>
                      <strong>{summaryLabel}</strong>
                      <p className={styles.muted}>
                        {eventTime.format(new Date(delivery.eventAt))} KST
                        {delivery.channelId && view.channels.some(({ id }) => id === delivery.channelId)
                          ? ` · #${view.channels.find(({ id }) => id === delivery.channelId)?.name}`
                          : ''}
                      </p>
                    </div>
                    <span
                      className={styles.pill}
                      data-tone={
                        delivery.state === 'sent'
                          ? 'success'
                          : delivery.state === 'failed'
                            ? 'danger'
                            : delivery.state === 'unknown'
                              ? 'warning'
                              : 'neutral'
                      }
                    >
                      {delivery.errorCode === 'channel_unavailable'
                        ? '채널 재연결 필요'
                        : deliveryStates[delivery.state]}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>자동 발송 이력이 없습니다.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
