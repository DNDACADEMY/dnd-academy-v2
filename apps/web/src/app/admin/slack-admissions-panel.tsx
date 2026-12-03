import { type FormEvent, useEffect, useState } from 'react';

import {
  type SlackAdmissionRequest,
  type SlackAdmissionRule,
  type SlackAdmissionSetting,
  type SlackAdmissionView,
  type SlackChannel,
  slackAdmissionRules,
} from '@/lib/cms/slack-admissions-contract';

import styles from './styles.module.scss';

const route = '/api/admin/admissions/slack-alerts';
const labels = { summary: '모집 현황 요약', health: '집계 지연·복구' };
const deliveryLabels = { summary: labels.summary, delayed: '집계 지연', recovered: '집계 복구' };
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

function RuleForm({
  rule,
  initial,
  channels,
  onSave,
}: {
  rule: SlackAdmissionRule;
  initial?: SlackAdmissionSetting;
  channels: SlackChannel[];
  onSave: (setting: SlackAdmissionSetting) => void;
}) {
  const [query, setQuery] = useState('');
  const [channelId, setChannelId] = useState(initial?.channelId ?? '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const canSend = channels.some(({ id }) => id === channelId);
  const keyword = query.trim().replace(/^#/, '').toLowerCase();
  const visible = channels.filter(({ id, name }) => id === channelId || name.toLowerCase().includes(keyword));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const test = button?.value === 'test';
    const sendAt = String(new FormData(event.currentTarget).get('sendAt') ?? '');
    setBusy(true);
    setFeedback(undefined);
    try {
      if (test) {
        await sendRequest({ action: 'test', channelId });
      } else {
        const setting: SlackAdmissionSetting =
          rule === 'summary' ? { channelId, enabled, rule, sendAt } : { channelId, enabled, rule, sendAt: null };
        await sendRequest({ action: 'save', ...setting });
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
    <section className={styles.card} aria-labelledby={`slack-rule-${rule}`}>
      <div className={styles.cardHeading}>
        <div>
          <h3 id={`slack-rule-${rule}`}>{labels[rule]}</h3>
          <p>
            {rule === 'summary'
              ? '모집 기간의 누적과 오늘 순증을 보냅니다.'
              : '정각 집계가 15분 늦어지거나 다시 정상으로 돌아오면 보냅니다.'}
          </p>
        </div>
      </div>
      <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.fields} disabled={busy}>
          <label>
            {labels[rule]} 채널 검색
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="#채널 이름"
            />
          </label>
          <label>
            {labels[rule]} 채널
            <select value={channelId} onChange={(event) => setChannelId(event.target.value)} required>
              <option value="">채널을 선택하세요</option>
              {channelId && !canSend && <option value={channelId}>기존 채널 · 재연결 필요</option>}
              {visible.map((channel) => (
                <option value={channel.id} key={channel.id}>
                  #{channel.name}
                  {channel.isPrivate ? ' · 비공개' : ''}
                </option>
              ))}
            </select>
          </label>
          {!visible.length && query && <p className={styles.muted}>일치하는 채널이 없습니다.</p>}
          {rule === 'summary' && (
            <label>
              발송 시각 (KST)
              <input type="time" name="sendAt" defaultValue={initial?.sendAt ?? '18:10'} required />
            </label>
          )}
          <label>
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> 알림 사용
          </label>
          <div className={styles.buttons}>
            <button
              type="submit"
              value="save"
              className={styles.primary}
              disabled={!channelId || (enabled && !canSend)}
            >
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

export function SlackAdmissionsPanel() {
  const [view, setView] = useState<SlackAdmissionView>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(route, { cache: 'no-store', signal: controller.signal })
      .then(readResponse<SlackAdmissionView>)
      .then(setView)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Slack 설정 조회 실패');
      });
    return () => controller.abort();
  }, [refresh]);

  return (
    <div className={styles.slackAlerts}>
      <section className={styles.card}>
        <div className={styles.cardHeading}>
          <div>
            <h2>Slack 알림</h2>
            <p>봇을 초대한 채널에서 모집 알림을 받을 수 있습니다.</p>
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
        {view?.connection === 'unconfigured' && <p role="status">Slack 봇 연결이 필요합니다.</p>}
        {view?.connection === 'unavailable' && (
          <p role="status">Slack 채널을 불러오지 못했습니다. 봇 권한과 연결을 확인해 주세요.</p>
        )}
        {view?.connection === 'ready' && !view.channels.length && (
          <p role="status">봇을 채널에 초대한 뒤 새로고침해 주세요.</p>
        )}
      </section>
      {view && (
        <>
          <div className={styles.admissionsGrid}>
            {slackAdmissionRules.map((rule) => (
              <RuleForm
                key={rule}
                rule={rule}
                initial={view.rules.find((entry) => entry.rule === rule)}
                channels={view.channels}
                onSave={(setting) =>
                  setView((previous) =>
                    previous
                      ? { ...previous, rules: [...previous.rules.filter(({ rule }) => rule !== setting.rule), setting] }
                      : previous,
                  )
                }
              />
            ))}
          </div>
          <section className={styles.card}>
            <div className={styles.cardHeading}>
              <h3>최근 자동 발송</h3>
            </div>
            {view.deliveries.length ? (
              <ul className={styles.cohortList}>
                {view.deliveries.map((delivery) => (
                  <li key={delivery.id}>
                    <div>
                      <strong>{deliveryLabels[delivery.event]}</strong>
                      <p className={styles.muted}>
                        {eventTime.format(new Date(delivery.eventAt))} KST
                        {delivery.channelId && view.channels.some(({ id }) => id === delivery.channelId)
                          ? ` · #${view.channels.find(({ id }) => id === delivery.channelId)?.name}`
                          : ''}
                      </p>
                    </div>
                    <span className={styles.pill} data-tone={delivery.state === 'sent' ? 'green' : 'neutral'}>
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
