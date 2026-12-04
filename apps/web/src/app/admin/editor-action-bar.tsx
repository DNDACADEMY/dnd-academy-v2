import { type ReactNode, useEffect, useRef } from 'react';

import styles from './styles.module.scss';

type SaveStatus = { label: string; tone: 'info' | 'warning' | 'success' | 'neutral' };

export const editorStatuses = {
  busy: { label: '처리 중…', tone: 'info' },
  dirty: { label: '저장하지 않은 변경 사항', tone: 'warning' },
  published: { label: '현재 게시본', tone: 'success' },
  changedDraft: { label: '공개 중 · 수정 초안', tone: 'warning' },
  draft: { label: '게시 대기 중인 초안', tone: 'warning' },
  fresh: { label: '새 초안', tone: 'neutral' },
  hidden: { label: '비공개', tone: 'neutral' },
} as const satisfies Record<string, SaveStatus>;

export function EditorActionBar({
  className,
  status,
  feedback,
  extraStatus,
  children,
}: {
  className?: string;
  status?: SaveStatus;
  feedback?: { message: string; error?: boolean };
  extraStatus?: ReactNode;
  children: ReactNode;
}) {
  const footerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const footer = footerRef.current;
    const editor = footer?.parentElement;
    if (!footer || !editor) return;

    let frame: number | undefined;
    const revealFocusedField = (event: FocusEvent) => {
      const field = event.target;
      if (!(field instanceof HTMLElement) || footer.contains(field)) return;
      if (frame !== undefined) cancelAnimationFrame(frame);
      // Measure after the browser scrolls the focused control into view.
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== field) return;
        const control = field.getBoundingClientRect();
        const actions = footer.getBoundingClientRect();
        if (control.bottom > actions.top && control.top < actions.bottom && actions.top < window.innerHeight) {
          field.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
      });
    };
    editor.addEventListener('focusin', revealFocusedField);
    return () => {
      editor.removeEventListener('focusin', revealFocusedField);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <footer ref={footerRef} className={className ? `${styles.editorFooter} ${className}` : styles.editorFooter}>
      {(status || extraStatus) && (
        <div className={styles.editorSaveState}>
          {status && (
            <span className={styles.pill} data-tone={status.tone} role="status">
              {status.label}
            </span>
          )}
          {extraStatus}
        </div>
      )}
      <div className={styles.buttons}>{children}</div>
      {feedback && (
        <p
          className={`${styles.editorFeedback} ${feedback.error ? styles.error : styles.status}`}
          role={feedback.error ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}
    </footer>
  );
}
