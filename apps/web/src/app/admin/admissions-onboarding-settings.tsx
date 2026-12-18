import { useState } from 'react';

import type { EmailTemplateKind, OnboardingSettings } from '@/lib/cms/onboarding-contract';

import styles from './styles.module.scss';

export function AdmissionsOnboardingSettings({
  settings,
  mailConfigured,
  busy,
  onSave,
  onTestEmail,
}: {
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

  return (
    <section className={styles.card} aria-label="메일 및 슬랙 초대 설정">
      <div className={styles.cardHeading}>
        <h2>메일 · 슬랙 초대 설정</h2>
        <p>
          발신 계정은 <code>contact.dnd.ac@gmail.com</code>이며, 변수{' '}
          <code>{'{{이름}} {{직군}} {{기수}} {{슬랙초대링크}}'}</code>를 사용할 수 있습니다.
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
    </section>
  );
}
