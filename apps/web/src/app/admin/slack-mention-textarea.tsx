'use client';

import { type KeyboardEvent, useMemo, useRef, useState } from 'react';

import type { SlackMeetingMember } from '@/lib/cms/regular-meeting-contract';

import {
  filterMentionOptions,
  findMentionAtCursor,
  type MentionMatch,
  type MentionOption,
} from './slack-notice-mentions';

import editorStyles from './weekly-notices.module.scss';

export default function SlackMentionTextarea({
  value,
  editable,
  members,
  maxLength,
  rows = 4,
  placeholder,
  onChange,
}: {
  value: string;
  editable: boolean;
  members?: SlackMeetingMember[] | null;
  maxLength: number;
  rows?: number;
  placeholder: string;
  onChange: (next: string) => void;
}) {
  const [mentionMatch, setMentionMatch] = useState<MentionMatch | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const mentionOptions = useMemo(
    () => (mentionMatch ? filterMentionOptions(mentionMatch.query, members) : []),
    [mentionMatch, members],
  );

  function updateMention(nextValue: string, cursor: number | null) {
    if (!editable || cursor === null) {
      setMentionMatch(null);
      return;
    }
    setMentionMatch(findMentionAtCursor(nextValue, cursor));
    setMentionIndex(0);
  }

  function insertMention(option: MentionOption) {
    if (!mentionMatch) return;
    const next = `${value.slice(0, mentionMatch.start)}${option.insert}${value.slice(mentionMatch.end)}`;
    if (next.length > maxLength) {
      setMentionMatch(null);
      return;
    }
    const nextCursor = mentionMatch.start + option.insert.length;
    onChange(next);
    setMentionMatch(null);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!mentionOptions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMentionIndex((current) => (current + 1) % mentionOptions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMentionIndex((current) => (current - 1 + mentionOptions.length) % mentionOptions.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const selected = mentionOptions[mentionIndex] ?? mentionOptions[0];
      if (selected) insertMention(selected);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setMentionMatch(null);
    }
  }

  return (
    <div className={editorStyles.mentionWrap}>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          updateMention(next, event.target.selectionStart);
        }}
        onClick={(event) => updateMention(value, event.currentTarget.selectionStart)}
        onKeyUp={(event) => {
          if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
            updateMention(event.currentTarget.value, event.currentTarget.selectionStart);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => setMentionMatch(null)}
        placeholder={placeholder}
        maxLength={maxLength}
        rows={rows}
        required
      />
      {editable && mentionOptions.length > 0 && (
        <ul className={editorStyles.mentionMenu} role="listbox" aria-label="Slack 멘션 후보">
          {mentionOptions.map((option, index) => (
            <li key={option.key} role="option" aria-selected={index === mentionIndex}>
              <button
                type="button"
                className={editorStyles.mentionItem}
                data-active={index === mentionIndex}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insertMention(option);
                }}
              >
                <strong>{option.label}</strong>
                <span>{option.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
