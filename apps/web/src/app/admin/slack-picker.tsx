'use client';

import { type ReactNode, useEffect, useId, useState } from 'react';

import styles from './weekly-notices.module.scss';

export type SlackPickerOption = {
  id: string;
  label: string;
  searchText: string;
  detail?: string;
};

export default function SlackPicker({
  options,
  selectedId,
  disabled,
  onSelect,
  label,
  placeholder,
  resultsLabel,
  children,
}: {
  options: SlackPickerOption[];
  selectedId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  label: string;
  placeholder: string;
  resultsLabel: string;
  children?: ReactNode;
}) {
  const fieldId = useId();
  const resultsId = useId();
  const [search, setSearch] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const selected = options.find(({ id }) => id === selectedId);
  const query = search?.trim().replace(/^[#@]/, '').normalize('NFC').toLowerCase() ?? '';
  const matches = options.filter(({ searchText }) => searchText.normalize('NFC').toLowerCase().includes(query));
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
      <label htmlFor={fieldId}>{label}</label>
      <input
        id={fieldId}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-controls={resultsId}
        aria-expanded={open}
        aria-activedescendant={activeOptionId}
        placeholder={placeholder}
        disabled={disabled || !options.length}
        value={search ?? selected?.label ?? ''}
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
      {children}
      <div className={styles.channelResults} hidden={!open}>
        <ul id={resultsId} className={styles.channelOptions} role="listbox" aria-label={resultsLabel}>
          {matches.map(({ id, label: optionLabel, detail }) => (
            <li
              key={id}
              id={optionId(id)}
              role="option"
              aria-selected={selectedId === id}
              data-active={active?.id === id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(id)}
            >
              <span>{optionLabel}</span>
              {detail && <small>{detail}</small>}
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
