import { type ReactNode, useId } from 'react';

import type { HomeInput } from '@/lib/cms/home-contract';

import { RowActions, replaceRow } from './editor-row';

import styles from '../styles.module.scss';

export type FaqDraft = HomeInput['faqs'][number] & { editorId: number };

function FaqRow({
  row,
  open,
  onToggle,
  onChange,
  actions,
}: {
  row: FaqDraft;
  open: boolean;
  onToggle: () => void;
  onChange: (change: Partial<HomeInput['faqs'][number]>) => void;
  actions: ReactNode;
}) {
  const id = useId();
  return (
    <div className={styles.faqRow} role="group" aria-labelledby={`${id}-question`}>
      <div className={styles.faqSummary}>
        <button
          type="button"
          aria-labelledby={`${id}-question ${id}-visibility`}
          className={styles.faqToggle}
          aria-expanded={open}
          aria-controls={`${id}-fields`}
          onClick={onToggle}
        >
          <span id={`${id}-question`} className={styles.faqQuestion}>
            {row.question || '새 질문'}
          </span>
          <span id={`${id}-visibility`} className={styles.pill} data-tone={row.visible ? 'success' : 'neutral'}>
            {row.visible ? '공개' : '비공개'}
          </span>
        </button>
        {actions}
      </div>
      <div id={`${id}-fields`} className={styles.faqFields} hidden={!open}>
        <label>
          질문
          <input
            value={row.question}
            maxLength={300}
            onChange={(event) => onChange({ question: event.target.value })}
          />
        </label>
        <label>
          답변
          <textarea
            value={row.answer}
            maxLength={8000}
            onChange={(event) => onChange({ answer: event.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={row.visible}
            onChange={(event) => onChange({ visible: event.target.checked })}
          />
          홈에 공개
        </label>
      </div>
    </div>
  );
}

export function FaqEditor({
  rows,
  expanded,
  onToggle,
  onAdd,
  onChange,
}: {
  rows: FaqDraft[];
  expanded: ReadonlySet<number>;
  onToggle: (id: number) => void;
  onAdd: () => void;
  onChange: (rows: FaqDraft[]) => void;
}) {
  return (
    <div className={styles.homeFields}>
      <div className={styles.mediaSlotHeading}>
        <h3>FAQ {rows.length}개</h3>
        <button type="button" disabled={rows.length === 100} onClick={onAdd}>
          질문 추가
        </button>
      </div>
      <p className={styles.muted}>공개한 질문이 없으면 홈페이지에서 FAQ 섹션이 숨겨집니다.</p>
      {rows.map((row, index) => (
        <FaqRow
          key={row.editorId}
          row={row}
          open={expanded.has(row.editorId)}
          onToggle={() => onToggle(row.editorId)}
          onChange={(value) => onChange(replaceRow(rows, index, { ...row, ...value }))}
          actions={<RowActions rows={rows} index={index} onChange={onChange} />}
        />
      ))}
    </div>
  );
}
