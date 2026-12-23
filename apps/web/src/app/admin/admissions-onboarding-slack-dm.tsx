'use client';

import { type FormEvent, useState } from 'react';

import type { SlackDmSummary } from '@/lib/cms/onboarding-slack';

import { mutateOnboarding } from './admissions-onboarding-api';

import styles from './styles.module.scss';

export function AdmissionsOnboardingSlackDmPanel({
  cohortId,
  cohortOrdinal,
  busy,
}: {
  cohortId: number;
  cohortOrdinal: number;
  busy: boolean;
}) {
  const [channelId, setChannelId] = useState('C0CUB7KJHMZ');
  const [namesText, setNamesText] = useState('');
  const [template, setTemplate] = useState(
    `안녕하세요, {{이름}}님! DND ${cohortOrdinal}기 운영진입니다. 🙂\n\n원활한 기수 확인과 소통을 위해 Slack 표시 이름을 아래 형식으로 변경해 주시길 부탁드립니다!\n• 변경 형식: *[${cohortOrdinal}기] {{이름}}*\n• 변경 방법: Slack 프로필 클릭 → *프로필* → *편집* → *표시 이름* 수정\n\n프로필 사진 설정과 Slack 앱 상시 알림 설정도 함께 확인 부탁드립니다.\n궁금한 점이 있으시면 아래 운영진에게 편하게 문의해 주세요!\n• 운영 : <@U02529LTV3L> / 개발 : <@U07L723NNSC> / 디자인 : <@U01HSH9HA9H>`,
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SlackDmSummary | null>(null);

  const parsedNames = namesText
    .split(/[,\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || busy || !channelId.trim() || !parsedNames.length || !template.trim()) return;
    setSending(true);
    setError('');
    try {
      const summary = await mutateOnboarding<SlackDmSummary>({
        action: 'send-slack-dm',
        cohortId,
        channelId: channelId.trim(),
        names: parsedNames,
        template: template.trim(),
      });
      setResult(summary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '디디 DM 발송에 실패했습니다.');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={styles.card} aria-label="디디 Slack DM 발송">
      <h3>디디 Slack DM 발송</h3>
      <p className={styles.muted}>지정한 Slack 채널 참여 멤버 중에서만 이름으로 정확히 매칭해 디디 DM을 전송합니다.</p>
      <form className={styles.form} onSubmit={handleSubmit}>
        <label>
          기준 Slack 채널 ID
          <input
            value={channelId}
            onChange={(event) => setChannelId(event.target.value)}
            placeholder="예: C0CUB7KJHMZ"
            required
          />
        </label>
        <label>
          대상 이름 (쉼표 또는 줄바꿈 구분)
          <input
            value={namesText}
            onChange={(event) => setNamesText(event.target.value)}
            placeholder="예: 정다운, 최수인, 권민찬"
            required
          />
        </label>
        <label>
          DM 메시지 (&#123;&#123;이름&#125;&#125; 자동 치환)
          <textarea
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
            rows={8}
            maxLength={2000}
            required
          />
        </label>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.buttons}>
          <button
            type="submit"
            className={styles.primary}
            disabled={sending || busy || !channelId.trim() || !parsedNames.length || !template.trim()}
          >
            {sending ? '디디 DM 전송 중…' : `디디 DM 전송 (${parsedNames.length}명)`}
          </button>
        </div>
      </form>
      {result && (
        <div role="status" style={{ marginTop: '1rem' }}>
          <p>
            <strong>
              발송 결과: 성공 {result.sent}건 / 실패 {result.failed}건
            </strong>
          </p>
          <table>
            <thead>
              <tr>
                <th>이름</th>
                <th>Slack 표시명</th>
                <th>User ID</th>
                <th>DM 채널</th>
                <th>메시지 ts</th>
                <th>결과</th>
              </tr>
            </thead>
            <tbody>
              {result.results.map((item) => (
                <tr key={item.name}>
                  <td>{item.name}</td>
                  <td>{item.displayName ?? '—'}</td>
                  <td>{item.userId ?? '—'}</td>
                  <td>{item.dmChannel ?? '—'}</td>
                  <td>{item.ts ?? '—'}</td>
                  <td>{item.ok ? '발송 완료' : (item.error ?? '실패')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
