import { useMemo, useRef, useState } from 'react';

import type { EmailTemplateKind, OnboardingSettings } from '@/lib/cms/onboarding-contract';
import { defaultOnboardingSettings, renderOnboardingTemplate } from '@/lib/cms/onboarding-template';

import styles from './styles.module.scss';

const templateVariables = [
  ['{{이름}}', '이름'],
  ['{{직군}}', '직군'],
  ['{{기수}}', '기수'],
  ['{{예비순위}}', '예비순위'],
  ['{{슬랙초대링크}}', '슬랙 초대 링크'],
] as const;

type EditorViewMode = 'split' | 'edit' | 'preview';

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
  const [activeTab, setActiveTab] = useState<EmailTemplateKind>('INITIAL_PASS');
  const [viewMode, setViewMode] = useState<EditorViewMode>('split');
  const [slackInviteUrl, setSlackInviteUrl] = useState(settings.slackInviteUrl);
  const [initialPassSubject, setInitialPassSubject] = useState(settings.initialPassSubject);
  const [initialPassBody, setInitialPassBody] = useState(settings.initialPassBody);
  const [waitlistNoticeSubject, setWaitlistNoticeSubject] = useState(settings.waitlistNoticeSubject);
  const [waitlistNoticeBody, setWaitlistNoticeBody] = useState(settings.waitlistNoticeBody);
  const [waitlistPromotedSubject, setWaitlistPromotedSubject] = useState(settings.waitlistPromotedSubject);
  const [waitlistPromotedBody, setWaitlistPromotedBody] = useState(settings.waitlistPromotedBody);
  const [testEmail, setTestEmail] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const activeSubject =
    activeTab === 'INITIAL_PASS'
      ? initialPassSubject
      : activeTab === 'WAITLIST_NOTICE'
        ? waitlistNoticeSubject
        : waitlistPromotedSubject;
  const activeBody =
    activeTab === 'INITIAL_PASS'
      ? initialPassBody
      : activeTab === 'WAITLIST_NOTICE'
        ? waitlistNoticeBody
        : waitlistPromotedBody;
  const setActiveSubject =
    activeTab === 'INITIAL_PASS'
      ? setInitialPassSubject
      : activeTab === 'WAITLIST_NOTICE'
        ? setWaitlistNoticeSubject
        : setWaitlistPromotedSubject;
  const setActiveBody =
    activeTab === 'INITIAL_PASS'
      ? setInitialPassBody
      : activeTab === 'WAITLIST_NOTICE'
        ? setWaitlistNoticeBody
        : setWaitlistPromotedBody;

  const preview = useMemo(() => {
    const vars = {
      name: '홍길동',
      position: '프론트엔드',
      cohort: `${cohortOrdinal}기`,
      slackInviteUrl: slackInviteUrl.trim() || 'https://join.slack.com/t/dnd/shared_invite/example',
      waitlistRank: 1,
    };
    const htmlBody = renderOnboardingTemplate(activeBody, vars).html;
    const srcDoc = [
      '<!doctype html>',
      '<html lang="ko">',
      '<head>',
      '<meta charset="utf-8" />',
      '<meta name="color-scheme" content="light" />',
      '<style>',
      'html, body { margin: 0; padding: 0; background: #f8fafc; color: #1f2937; color-scheme: light; }',
      'body { padding: 18px 16px 24px; word-break: keep-all; overflow-wrap: break-word; }',
      'a { color: #1d4ed8; }',
      '</style>',
      '</head>',
      `<body>${htmlBody}</body>`,
      '</html>',
    ].join('');
    return {
      subject: renderOnboardingTemplate(activeSubject, vars).text,
      srcDoc,
    };
  }, [cohortOrdinal, slackInviteUrl, activeSubject, activeBody]);

  function insertAtCursor(before: string, after = '', placeholder = '') {
    const el = textareaRef.current;
    if (!el) {
      setActiveBody((prev) => `${prev}${before}${placeholder}${after}`);
      return;
    }
    const start = el.selectionStart ?? activeBody.length;
    const end = el.selectionEnd ?? activeBody.length;
    const selected = activeBody.slice(start, end) || placeholder;
    const next = `${activeBody.slice(0, start)}${before}${selected}${after}${activeBody.slice(end)}`;
    setActiveBody(next);
    const cursorPos = start + before.length + selected.length + after.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }

  function restoreDefaultTemplate() {
    const label =
      activeTab === 'INITIAL_PASS'
        ? '최초 합격 안내'
        : activeTab === 'WAITLIST_NOTICE'
          ? '예비 합격 안내'
          : '예비 추합 안내';
    if (!window.confirm(`${label} 본문을 DND 기본 양식으로 되돌릴까요?`)) return;
    const defaults = defaultOnboardingSettings(settings.cohortId);
    if (activeTab === 'INITIAL_PASS') {
      setInitialPassSubject(defaults.initialPassSubject);
      setInitialPassBody(defaults.initialPassBody);
    } else if (activeTab === 'WAITLIST_NOTICE') {
      setWaitlistNoticeSubject(defaults.waitlistNoticeSubject);
      setWaitlistNoticeBody(defaults.waitlistNoticeBody);
    } else {
      setWaitlistPromotedSubject(defaults.waitlistPromotedSubject);
      setWaitlistPromotedBody(defaults.waitlistPromotedBody);
    }
  }

  return (
    <section className={styles.card} aria-label="메일 및 슬랙 초대 설정">
      <div className={styles.cardHeading}>
        <h2>메일 · 슬랙 초대 설정</h2>
        <p>왼쪽에서 작성하면 오른쪽에 실제 수신 메일 화면이 바로 반영됩니다.</p>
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
            waitlistNoticeSubject,
            waitlistNoticeBody,
            waitlistPromotedSubject,
            waitlistPromotedBody,
          });
        }}
      >
        <fieldset disabled={busy} className={styles.fields}>
          <div className={styles.mailEditorTop}>
            <label className={styles.mailEditorInvite}>
              <span>
                슬랙 초대 링크 (<code>{'{{슬랙초대링크}}'}</code>에 자동 삽입)
              </span>
              <input
                type="url"
                value={slackInviteUrl}
                onChange={(event) => setSlackInviteUrl(event.target.value)}
                placeholder="https://join.slack.com/t/..."
              />
            </label>
            <div className={styles.buttons}>
              <button type="button" className={styles.secondary} onClick={restoreDefaultTemplate}>
                기본 양식 불러오기
              </button>
              <button type="submit" className={styles.primary}>
                설정 저장
              </button>
            </div>
          </div>

          <div className={styles.mailEditorBar}>
            <div className={styles.mailEditorTabs} role="tablist" aria-label="메일 템플릿 선택">
              {(
                [
                  ['INITIAL_PASS', '최초 합격 안내'],
                  ['WAITLIST_NOTICE', '예비 합격 안내'],
                  ['WAITLIST_PROMOTED', '예비 추합 안내'],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === kind}
                  className={`${styles.mailEditorTab} ${activeTab === kind ? styles.mailEditorTabActive : ''}`}
                  onClick={() => setActiveTab(kind)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={styles.mailEditorTabs} role="group" aria-label="화면 보기 전환">
              {(
                [
                  ['split', '나란히 보기'],
                  ['edit', '편집만 크게'],
                  ['preview', '미리보기 크게'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={viewMode === mode}
                  className={`${styles.mailEditorTab} ${viewMode === mode ? styles.mailEditorTabActive : ''}`}
                  onClick={() => setViewMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className={`${styles.mailEditorSplit} ${viewMode !== 'split' ? styles.mailEditorSingle : ''}`}>
            {viewMode !== 'preview' && (
              <div className={styles.mailEditorPane}>
                <label>
                  메일 제목
                  <input
                    aria-label="메일 제목"
                    value={activeSubject}
                    onChange={(event) => setActiveSubject(event.target.value)}
                    maxLength={200}
                  />
                </label>

                <div className={styles.mailBodyBox}>
                  <div className={styles.mailToolbar} role="toolbar" aria-label="메일 서식 도구">
                    <div className={styles.mailToolbarGroup}>
                      <button
                        type="button"
                        className={styles.mailToolBtn}
                        onClick={() => insertAtCursor('\n### ', '\n', '소제목')}
                      >
                        소제목
                      </button>
                      <button
                        type="button"
                        className={styles.mailToolBtn}
                        onClick={() => insertAtCursor('**', '**', '강조 내용')}
                      >
                        굵게
                      </button>
                      <button
                        type="button"
                        className={styles.mailToolBtn}
                        onClick={() => insertAtCursor('\n- ', '', '항목')}
                      >
                        목록
                      </button>
                      <button
                        type="button"
                        className={styles.mailToolBtn}
                        onClick={() => insertAtCursor('[', '](https://)', '링크 텍스트')}
                      >
                        링크
                      </button>
                    </div>
                    <div className={styles.mailToolbarGroup}>
                      {templateVariables.map(([token, label]) => (
                        <button
                          key={token}
                          type="button"
                          className={styles.mailVarBtn}
                          title={`${label} 변수 삽입`}
                          onClick={() => insertAtCursor(token)}
                        >
                          + {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    ref={textareaRef}
                    aria-label="메일 본문"
                    className={styles.mailTextarea}
                    value={activeBody}
                    onChange={(event) => setActiveBody(event.target.value)}
                    maxLength={10000}
                  />
                </div>
              </div>
            )}

            {viewMode !== 'edit' && (
              <div className={styles.mailEditorPane} aria-label="메일 미리보기">
                <div className={styles.mailPreviewCard}>
                  <div className={styles.mailPreviewHeader}>
                    <div className={styles.mailPreviewRow}>
                      <span className={styles.mailPreviewLabel}>보낸사람</span>
                      <strong>DND &lt;contact.dnd.ac@gmail.com&gt;</strong>
                    </div>
                    <div className={styles.mailPreviewRow}>
                      <span className={styles.mailPreviewLabel}>받는사람</span>
                      <span>홍길동 (프론트엔드 · {cohortOrdinal}기 예시)</span>
                    </div>
                    <div className={styles.mailPreviewRow}>
                      <span className={styles.mailPreviewLabel}>제목</span>
                      <strong>{preview.subject || '(제목 없음)'}</strong>
                    </div>
                  </div>
                  <iframe
                    title="메일 HTML 미리보기"
                    sandbox="allow-popups"
                    srcDoc={preview.srcDoc}
                    className={styles.mailPreviewFrame}
                  />
                </div>
              </div>
            )}
          </div>
        </fieldset>
      </form>

      <form
        className={styles.mailTestBar}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!testEmail.trim()) return;
          await onTestEmail(activeTab, testEmail.trim());
        }}
      >
        <label className={styles.mailTestInput}>
          현재 탭(
          {activeTab === 'INITIAL_PASS' ? '최초 합격' : activeTab === 'WAITLIST_NOTICE' ? '예비 합격' : '예비 추합'})
          테스트 메일 받기
          <input
            type="email"
            value={testEmail}
            disabled={busy || !mailConfigured}
            onChange={(event) => setTestEmail(event.target.value)}
            placeholder="본인 이메일 입력 (예: admin@example.com)"
            required
          />
        </label>
        <button type="submit" className={styles.secondary} disabled={busy || !mailConfigured}>
          테스트 메일 발송
        </button>
      </form>
    </section>
  );
}
