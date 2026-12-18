import { useMemo, useState } from 'react';

import type { EmailTemplateKind, OnboardingSettings } from '@/lib/cms/onboarding-contract';
import { renderOnboardingTemplate } from '@/lib/cms/onboarding-template';

import styles from './styles.module.scss';

export function AdmissionsOnboardingSettings({
  cohortOrdinal,
  settings,
  mailConfigured,
  busy,
  onSave,
  onTestEmail,
}: {
  cohortOrdinal: number;
  settings: OnboardingSettings;
  mailConfigured: boolean;
  busy: boolean;
  onSave: (input: Omit<OnboardingSettings, 'cohortId' | 'updatedAt'>) => Promise<void>;
  onTestEmail: (templateKind: EmailTemplateKind, toEmail: string) => Promise<void>;
}) {
  const [slackInviteUrl, setSlackInviteUrl] = useState(settings.slackInviteUrl);
  const [initialPassSubject, setInitialPassSubject] = useState(settings.initialPassSubject);
  const [initialPassBody, setInitialPassBody] = useState(settings.initialPassBody);
  const [waitlistPromotedSubject, setWaitlistPromotedSubject] = useState(settings.waitlistPromotedSubject);
  const [waitlistPromotedBody, setWaitlistPromotedBody] = useState(settings.waitlistPromotedBody);
  const [testTemplateKind, setTestTemplateKind] = useState<EmailTemplateKind>('INITIAL_PASS');
  const [testEmail, setTestEmail] = useState('');

  const preview = useMemo(() => {
    const vars = {
      name: '홍길동',
      position: '프론트엔드',
      cohort: `${cohortOrdinal}기`,
      slackInviteUrl: slackInviteUrl.trim() || 'https://join.slack.com/t/dnd/shared_invite/example',
    };
    const rawSubject = testTemplateKind === 'INITIAL_PASS' ? initialPassSubject : waitlistPromotedSubject;
    const rawBody = testTemplateKind === 'INITIAL_PASS' ? initialPassBody : waitlistPromotedBody;
    return {
      subject: renderOnboardingTemplate(rawSubject, vars).text,
      html: renderOnboardingTemplate(rawBody, vars).html,
    };
  }, [
    cohortOrdinal,
    slackInviteUrl,
    testTemplateKind,
    initialPassSubject,
    initialPassBody,
    waitlistPromotedSubject,
    waitlistPromotedBody,
  ]);

  return (
    <section className={styles.card} aria-label="메일 및 슬랙 초대 설정">
      <div className={styles.cardHeading}>
        <h2>메일 · 슬랙 초대 설정</h2>
        <p>
          발신 계정은 <code>contact.dnd.ac@gmail.com</code>이며, 변수{' '}
          <code>{'{{이름}} {{직군}} {{기수}} {{슬랙초대링크}}'}</code>와 서식(<code>### 소제목</code>,{' '}
          <code>**강조**</code>, <code>- 목록</code>, <code>[링크명](https://...)</code>)을 지원합니다.
        </p>
      </div>
      {!mailConfigured && (
        <p className={styles.error} role="status">
          Gmail 환경 변수(<code>DND_GMAIL_USER</code>, <code>DND_GMAIL_APP_PASSWORD</code>)가 아직 설정되지 않았습니다.
        </p>
      )}
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          await onSave({
            slackInviteUrl,
            initialPassSubject,
            initialPassBody,
            waitlistPromotedSubject,
            waitlistPromotedBody,
          });
        }}
      >
        <fieldset disabled={busy} className={styles.fields}>
          <label>
            슬랙 초대 링크{' '}
            <input
              type="url"
              value={slackInviteUrl}
              onChange={(event) => setSlackInviteUrl(event.target.value)}
              placeholder="https://join.slack.com/t/..."
            />
          </label>
          <label>
            최초 합격 메일 제목{' '}
            <input
              value={initialPassSubject}
              onChange={(event) => setInitialPassSubject(event.target.value)}
              maxLength={200}
            />
          </label>
          <label>
            최초 합격 메일 본문{' '}
            <textarea
              rows={6}
              value={initialPassBody}
              onChange={(event) => setInitialPassBody(event.target.value)}
              maxLength={10000}
            />
          </label>
          <label>
            예비 추합 메일 제목{' '}
            <input
              value={waitlistPromotedSubject}
              onChange={(event) => setWaitlistPromotedSubject(event.target.value)}
              maxLength={200}
            />
          </label>
          <label>
            예비 추합 메일 본문{' '}
            <textarea
              rows={6}
              value={waitlistPromotedBody}
              onChange={(event) => setWaitlistPromotedBody(event.target.value)}
              maxLength={10000}
            />
          </label>
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary}>
              설정 저장
            </button>
          </div>
        </fieldset>
      </form>
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!testEmail.trim()) return;
          await onTestEmail(testTemplateKind, testEmail.trim());
        }}
      >
        <fieldset disabled={busy || !mailConfigured} className={styles.fields}>
          <div className={styles.grid}>
            <label>
              테스트 템플릿{' '}
              <select
                value={testTemplateKind}
                onChange={(event) => setTestTemplateKind(event.target.value as EmailTemplateKind)}
              >
                <option value="INITIAL_PASS">최초 합격 안내</option>
                <option value="WAITLIST_PROMOTED">예비 추합 안내</option>
              </select>
            </label>
            <label>
              테스트 수신 이메일{' '}
              <input
                type="email"
                value={testEmail}
                onChange={(event) => setTestEmail(event.target.value)}
                placeholder="admin@example.com"
                required
              />
            </label>
          </div>
          <div className={styles.buttons}>
            <button type="submit" className={styles.secondary}>
              테스트 메일 발송
            </button>
          </div>
        </fieldset>
      </form>
      <div className={styles.fields} aria-label="메일 미리보기">
        <h3>실시간 미리보기 ({testTemplateKind === 'INITIAL_PASS' ? '최초 합격 안내' : '예비 추합 안내'})</h3>
        <p className={styles.muted}>제목: {preview.subject}</p>
        <iframe
          title="메일 HTML 미리보기"
          sandbox="allow-popups"
          srcDoc={preview.html}
          style={{
            width: '100%',
            minHeight: '360px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            background: '#f9fafb',
          }}
        />
      </div>
    </section>
  );
}
