'use client';

import { useEffect, useId, useState } from 'react';

import type { WeeklyNoticeWorkspace } from '@/lib/cms/weekly-slack-notices-contract';

import styles from './weekly-notices.module.scss';

export default function WeeklyNoticeChannelPicker({
  channels,
  channelId,
  disabled,
  onSelect,
  inherited,
}: {
  channels: WeeklyNoticeWorkspace['channels'];
  channelId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  inherited: boolean;
}) {
  const fieldId = useId();
  const resultsId = useId();
  const [search, setSearch] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const channel = channels?.find(({ id }) => id === channelId);
  const query = search?.trim().replace(/^#/, '').toLowerCase() ?? '';
  const matches = channels?.filter(({ name }) => name.toLowerCase().includes(query)) ?? [];
  const open = !disabled && search !== null;
  const active = open ? matches[activeIndex] : undefined;
  const optionId = (id: string) => `${resultsId}-${id}`;
  const activeOptionId = active ? optionId(active.id) : undefined;

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId]);

  function close() {
    setSearch(null);
    setActiveIndex(-1);
  }

  function select(id: string) {
    onSelect(id);
    close();
  }

  return (
    <div className={styles.channelPicker}>
      <label htmlFor={fieldId}>발송 채널</label>
      <input
        id={fieldId}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-controls={resultsId}
        aria-expanded={open}
        aria-activedescendant={activeOptionId}
        placeholder="예: #16기-공지"
        disabled={disabled || !channels?.length}
        value={search ?? (channel ? `#${channel.name}` : '')}
        onFocus={(event) => {
          event.currentTarget.select();
          setSearch('');
        }}
        onClick={() => {
          if (!open) setSearch('');
        }}
        onBlur={close}
        onChange={(event) => {
          setSearch(event.target.value);
          setActiveIndex(-1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) setSearch('');
            if (matches.length) {
              setActiveIndex((index) => {
                if (event.key === 'ArrowDown') return Math.min(index + 1, matches.length - 1);
                return index < 0 ? matches.length - 1 : Math.max(index - 1, 0);
              });
            }
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            if (!open) return;
            const match = active ?? (matches.length === 1 ? matches[0] : undefined);
            if (match) select(match.id);
          }
        }}
      />
      {inherited && <p className={styles.hint}>이전 주차에 발송한 채널</p>}
      {channel?.isPrivate && <p className={styles.hint}>비공개 채널</p>}
      {channelId && !channel && <p className={styles.hint}>이전에 선택한 채널에 접근할 수 없습니다.</p>}
      {channels === null && (
        <p className={styles.hint}>Slack 채널을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>
      )}
      {channels?.length === 0 && <p className={styles.hint}>디디를 발송할 Slack 채널에 초대해 주세요.</p>}
      <div className={styles.channelResults} hidden={!open}>
        <ul id={resultsId} className={styles.channelOptions} role="listbox" aria-label="Slack 채널 검색 결과">
          {matches.map(({ id, name, isPrivate }) => (
            <li
              key={id}
              id={optionId(id)}
              role="option"
              aria-selected={channelId === id}
              data-active={active?.id === id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(id)}
            >
              <span>#{name}</span>
              {isPrivate && <small>비공개</small>}
            </li>
          ))}
        </ul>
        {matches.length === 0 && (
          <p className={styles.hint} role="status">
            검색 결과가 없습니다.
          </p>
        )}
      </div>
    </div>
  );
}
