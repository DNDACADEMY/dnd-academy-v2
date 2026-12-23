'use client';

import { useCallback, useEffect, useState } from 'react';

import type { StandaloneNotice, StandaloneNoticeWorkspace } from '@/lib/cms/slack-notice-contract';

import SlackNoticeEditor, { noticeResult } from './slack-notice-editor';
import { useNoticeClock, useStandaloneNoticeReceipt } from './use-slack-notice-receipt';
import { useUnsavedChanges } from './use-unsaved-changes';
import { weeklyNoticeStatus } from './weekly-notice-status';

import styles from './styles.module.scss';
import editorStyles from './weekly-notices.module.scss';

export default function StandaloneNoticesPanel({
  cohortId,
  initialWorkspace,
}: {
  cohortId?: number;
  initialWorkspace?: StandaloneNoticeWorkspace;
}) {
  const [workspace, setWorkspace] = useState<StandaloneNoticeWorkspace | undefined>(initialWorkspace);
  const [chosenId, setChosenId] = useState<string>();
  const [draftId, setDraftId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useUnsavedChanges(unsaved);

  useEffect(() => {
    if (!cohortId || (reload === 0 && initialWorkspace !== undefined)) return;
    const controller = new AbortController();
    fetch(`/api/admin/standalone-notices?cohort=${cohortId}`, { cache: 'no-store', signal: controller.signal })
      .then(noticeResult<StandaloneNoticeWorkspace>)
      .then((data) => {
        if (!controller.signal.aborted) setWorkspace(data);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '별도 공지를 불러오지 못했습니다.');
      });
    return () => controller.abort();
  }, [cohortId, reload, initialWorkspace]);

  const notices = workspace?.notices ?? [];
  const selected = chosenId ?? (draftId ? undefined : notices[0]?.id);
  const targetId = selected ?? draftId;
  const notice = notices.find(({ id }) => id === selected);
  const now = useNoticeClock(notices.some(({ state }) => state === 'scheduled'));

  const updateReceipt = useCallback((confirmed: StandaloneNotice) => {
    setWorkspace(
      (current) =>
        current && {
          ...current,
          notices: current.notices.map((item) =>
            item.id === confirmed.id && item.revision < confirmed.revision ? confirmed : item,
          ),
        },
    );
  }, []);
  useStandaloneNoticeReceipt(notice, now, updateReceipt);

  function select(nextId?: string) {
    const alreadySelected = nextId ? nextId === selected : Boolean(draftId);
    if (alreadySelected || (unsaved && !window.confirm('저장하지 않은 공지 수정이 있습니다. 이동할까요?'))) return;
    setUnsaved(false);
    setChosenId(nextId);
    setDraftId(nextId ? undefined : crypto.randomUUID());
  }

  function change(updated: StandaloneNotice) {
    setWorkspace((current) => {
      if (!current) return current;
      const exists = current.notices.some(({ id }) => id === updated.id);
      return {
        ...current,
        notices: exists
          ? current.notices.map((item) =>
              item.id === updated.id && item.revision <= updated.revision ? updated : item,
            )
          : [updated, ...current.notices],
      };
    });
    setChosenId(updated.id);
    setDraftId(undefined);
  }

  return (
    <section className={editorStyles.workspace} aria-label="별도 공지 발송">
      {!cohortId ? (
        <p>등록된 기수가 없습니다.</p>
      ) : error ? (
        <div className={editorStyles.loadError}>
          <p role="alert" className={styles.error}>
            {error}
          </p>
          <button
            type="button"
            onClick={() => {
              setError('');
              setReload((count) => count + 1);
            }}
          >
            다시 시도
          </button>
        </div>
      ) : !workspace ? (
        <p role="status">별도 공지를 불러오는 중입니다.</p>
      ) : (
        <>
          <header className={editorStyles.toolbar}>
            <button type="button" className={styles.primary} onClick={() => select()} disabled={busy}>
              새 별도 공지
            </button>
            <span className={styles.pill} data-tone={workspace.channels?.length ? 'success' : 'warning'}>
              {workspace.channels?.length
                ? 'Slack 연결됨'
                : workspace.channels === null
                  ? 'Slack 채널 확인 필요'
                  : 'Slack 채널 초대 필요'}
            </span>
          </header>
          <div className={editorStyles.workspaceColumns}>
            <nav className={editorStyles.weekNavigator} aria-label="별도 공지 내역">
              {!notices.length && <p className={editorStyles.hint}>작성한 별도 공지가 없습니다.</p>}
              <ul className={editorStyles.weekList}>
                {notices.map((item) => {
                  const status = weeklyNoticeStatus(item, now);
                  const channel = workspace.channels?.find(({ id }) => id === item.channel_id);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-current={item.id === selected ? 'true' : undefined}
                        onClick={() => select(item.id)}
                      >
                        <strong>{item.title}</strong>
                        <span className={styles.pill} data-tone={status.tone}>
                          {status.label}
                        </span>
                        <small>{channel ? `#${channel.name}` : item.channel_id}</small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
            {targetId ? (
              <SlackNoticeEditor
                key={targetId}
                cohort={workspace.cohort}
                target={{ noticeId: targetId }}
                notice={notice}
                channels={workspace.channels}
                members={workspace.members}
                busy={busy}
                setBusy={setBusy}
                onUnsavedChange={setUnsaved}
                onChange={change}
                now={now}
              />
            ) : (
              <p className={styles.card}>새 별도 공지를 작성할 수 있습니다.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
