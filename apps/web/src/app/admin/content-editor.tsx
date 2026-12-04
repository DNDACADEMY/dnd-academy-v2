'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';

import type { ContentInput, ContentKind, ContentRecord } from '@/lib/cms/content-contract';

import { adminRequest } from './admin-request';
import { adminHref } from './admin-route';
import { readDraft } from './content-editor-draft';
import { OrganizerFields, ProjectFields, ReviewFields } from './content-editor-fields';
import { contentNames, Publication } from './content-panel-labels';
import { EditorActionBar, editorStatuses } from './editor-action-bar';
import LinkFields from './link-fields';
import type { MediaSelection } from './media-fields';
import SkillTagPicker from './skill-tag-picker';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

const MediaFields = dynamic(() => import('./media-fields'), { ssr: false });
const ContentPreview = dynamic(() => import('./content-preview'), { ssr: false });

export default function ContentEditor({
  kind,
  initial,
  submissionLinks,
  cohortNumber,
}: {
  kind: ContentKind;
  initial?: ContentRecord;
  submissionLinks: boolean;
  cohortNumber?: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<'basic' | 'links' | 'media'>('basic');
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [preview, setPreview] = useState<ContentInput>();
  const [mediaEdit, setMediaEdit] = useState<MediaSelection>();
  const [projectEdit, setProjectEdit] = useState<number | null>();
  const projectId = projectEdit === undefined ? (initial?.projectId ?? null) : projectEdit;
  const media: MediaSelection = mediaEdit ?? {
    thumbnail:
      initial?.thumbnailId || initial?.legacyThumbnail
        ? { mediaId: initial.thumbnailId, legacyUrl: initial.legacyThumbnail }
        : null,
    pdf: initial?.pdfId || initial?.legacyPdf ? { mediaId: initial.pdfId, legacyUrl: initial.legacyPdf } : null,
    gallery: initial?.images ?? [],
  };
  const destination = { section: 'content', kind, cohortNumber };
  const path = adminHref(destination);

  useUnsavedChanges(dirty);

  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    document.scrollingElement?.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  async function mutate(action: 'save' | 'publish' | 'unpublish' | 'delete', input?: ContentInput) {
    setMessage('');
    setFailed(false);
    setBusy(true);
    try {
      const live = action === 'unpublish';
      const result = await adminRequest<{ id: number }>('content', {
        action,
        kind,
        input,
        id: initial?.id ?? null,
        revisionId: (live ? initial?.liveRevisionId : initial?.revisionId) ?? null,
        editNumber: (live ? initial?.liveEditNumber : initial?.editNumber) ?? null,
      });
      setPreview(undefined);
      setDirty(false);
      if (action !== 'save') setMediaEdit(undefined);
      if (action === 'delete') {
        router.replace(path);
        router.refresh();
        return;
      }
      setMessage(
        action === 'save' ? '초안을 저장했습니다.' : action === 'publish' ? '게시했습니다.' : '공개를 중단했습니다.',
      );
      if (!initial) router.replace(adminHref({ ...destination, id: result.id }));
      router.refresh();
    } catch (error) {
      setFailed(true);
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function editorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const invalid = Array.from(form.elements).find(
      (control): control is HTMLInputElement | HTMLTextAreaElement =>
        (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) && !control.validity.valid,
    );
    if (invalid) {
      setTab('basic');
      requestAnimationFrame(() => invalid.reportValidity());
      return;
    }
    const input = readDraft(kind, new FormData(event.currentTarget), media, projectId);
    void mutate('save', input);
  }

  const status = busy
    ? editorStatuses.busy
    : dirty
      ? editorStatuses.dirty
      : !initial
        ? editorStatuses.fresh
        : initial.state === 'draft'
          ? initial.liveRevisionId != null
            ? editorStatuses.changedDraft
            : editorStatuses.draft
          : initial.state === 'published'
            ? editorStatuses.published
            : editorStatuses.hidden;

  return (
    <section className={`${styles.card} ${styles.editorCard}`}>
      <div className={styles.editorHeading}>
        <div>
          <Link href={path} scroll={false} className={styles.editorBack}>
            ← 목록으로
          </Link>
          <h1 tabIndex={-1} ref={headingRef}>
            {initial?.name ?? `새 ${contentNames[kind]}`}
          </h1>
          {initial ? (
            <div className={styles.editorMetadata}>
              <Publication row={initial} />
              {initial.cohort != null && <span>{initial.cohort}기</span>}
            </div>
          ) : (
            <p>내용을 입력하고 초안을 저장하세요.</p>
          )}
        </div>
        <div className={styles.editorHeadingActions}>
          {submissionLinks && initial?.liveRevisionId != null && (
            <Link
              href={adminHref({
                section: 'submissions',
                kind,
                target: initial.id,
                cohortNumber: initial.cohort ?? cohortNumber,
              })}
              className={styles.inlineLink}
            >
              수정 링크 발급
            </Link>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (formRef.current) setPreview(readDraft(kind, new FormData(formRef.current), media, projectId));
            }}
          >
            미리보기
          </button>
        </div>
      </div>
      <div className={styles.segmented} role="group" aria-label="편집 구역">
        <button type="button" aria-pressed={tab === 'basic'} onClick={() => setTab('basic')}>
          기본 정보
        </button>
        <button type="button" aria-pressed={tab === 'links'} onClick={() => setTab('links')}>
          외부 링크
        </button>
        {kind !== 'review' && (
          <button type="button" aria-pressed={tab === 'media'} onClick={() => setTab('media')}>
            미디어
          </button>
        )}
      </div>
      <div className={styles.editorBody}>
        {kind !== 'review' && tab === 'media' && (
          <MediaFields
            kind={kind}
            selection={media}
            disabled={busy}
            onChange={(selection) => {
              setMediaEdit(selection);
              setDirty(true);
            }}
          />
        )}
        <form
          ref={formRef}
          method="post"
          noValidate
          onSubmit={editorSubmit}
          onChange={() => setDirty(true)}
          key={initial?.revisionId ?? 'new'}
        >
          <fieldset disabled={busy} className={styles.editor}>
            <div className={styles.fields} hidden={tab !== 'basic'}>
              <label>
                이름 <input name="name" required maxLength={160} defaultValue={initial?.name} />
              </label>
              {kind === 'project' && (
                <ProjectFields initial={initial} defaultCohort={initial ? undefined : cohortNumber} />
              )}
              {kind === 'organizer' && <OrganizerFields initial={initial} />}
              {kind === 'review' && (
                <ReviewFields
                  initial={initial}
                  defaultCohort={initial ? undefined : cohortNumber}
                  projectId={projectId}
                  onProjectChange={(id) => {
                    setProjectEdit(id);
                    setDirty(true);
                  }}
                />
              )}
              {kind !== 'review' && <SkillTagPicker initial={initial?.skills ?? []} onChange={() => setDirty(true)} />}
            </div>
            <div className={styles.fields} hidden={tab !== 'links'}>
              <LinkFields kind={kind} initial={initial?.links ?? []} onEdit={() => setDirty(true)} />
            </div>
          </fieldset>
        </form>
      </div>
      <EditorActionBar
        status={status}
        feedback={message ? { message, error: failed } : undefined}
        extraStatus={
          initial?.liveRevisionId != null ? (
            <a
              className={styles.inlineLink}
              href={kind === 'review' ? '/reviews' : `/${kind}s/${initial.id}`}
              target="_blank"
              rel="noreferrer"
            >
              {kind === 'review' ? '공개 후기 보기' : '공개 상세 보기'} ↗
            </a>
          ) : undefined
        }
      >
        {initial?.liveRevisionId != null && (
          <button
            type="button"
            className={styles.danger}
            disabled={busy || dirty}
            onClick={() => {
              if (window.confirm('현재 게시본의 공개를 중단할까요?')) void mutate('unpublish');
            }}
          >
            공개 중단
          </button>
        )}
        {kind === 'organizer' && initial && (
          <button
            type="button"
            className={styles.danger}
            disabled={busy || dirty}
            onClick={() => {
              if (
                window.confirm(
                  `'${initial.name}' 프로필을 삭제할까요? 공개 페이지와 관리자 목록에서 제거되고 기존 수정 링크는 사용할 수 없게 됩니다.`,
                )
              ) {
                void mutate('delete');
              }
            }}
          >
            프로필 삭제
          </button>
        )}
        <button
          type="button"
          className={initial?.state === 'draft' && !dirty ? undefined : styles.primary}
          disabled={busy}
          onClick={() => formRef.current?.requestSubmit()}
        >
          초안 저장
        </button>
        {initial?.state === 'draft' && (
          <button
            type="button"
            className={!dirty ? styles.primary : undefined}
            disabled={busy || dirty}
            onClick={() => {
              if (window.confirm('저장한 초안을 공개할까요?')) void mutate('publish');
            }}
          >
            저장한 초안 게시
          </button>
        )}
      </EditorActionBar>
      {preview && <ContentPreview input={preview} kind={kind} id={initial?.id} onClose={() => setPreview(undefined)} />}
    </section>
  );
}
