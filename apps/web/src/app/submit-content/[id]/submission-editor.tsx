'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import SubmissionPreview from '@/components/pages/SubmissionPreview';
import { DNDLogo } from '@/lib/assets/logos';
import { linkKinds, linkLabels, safeContentLink } from '@/lib/cms/content-contract';
import {
  formatSubmissionTime,
  organizerProfileDetails,
  organizerProfileInput,
  type Submission,
  submissionLabels,
} from '@/lib/cms/submission-contract';

import { EditorActionBar, editorStatuses } from '../../admin/editor-action-bar';
import MediaPanel from '../../admin/media-panel';
import SkillTagPicker from '../../admin/skill-tag-picker';
import { useUnsavedChanges } from '../../admin/use-unsaved-changes';
import OrganizerProfileFields from './organizer-profile-fields';

import adminStyles from '../../admin/styles.module.scss';
import styles from './submission.module.scss';

type Field = 'thumbnail' | 'gallery' | 'pdf';
const attachments = { thumbnail: '대표 이미지', gallery: '갤러리 이미지', pdf: '발표 PDF' };
const localMediaId = 'local-preview';

async function post<T>(path: string, data: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(data),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(value?.message ?? '다시 시도해 주세요.');
  return value as T;
}

function normalizeComparableInput(value: Submission['input']) {
  return {
    ...value,
    title: value.title ?? '',
    skills: value.skills ?? [],
    images: value.images ?? [],
    thumbnailId: value.thumbnailId ?? null,
    pdfId: value.pdfId ?? null,
    organizerProfile: value.organizerProfile
      ? {
          ...value.organizerProfile,
          now: value.organizerProfile.now.filter((line) => line.trim()),
          previous: value.organizerProfile.previous.filter((line) => line.trim()),
        }
      : undefined,
  };
}

export default function SubmissionEditor({ id }: { id: string }) {
  const path = '/api/submissions/' + id;
  const [submission, setSubmission] = useState<Submission>();
  const [input, setInput] = useState<Submission['input']>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [field, setField] = useState<Field>();
  const [local, setLocal] = useState<string>();
  const [mobilePreview, setMobilePreview] = useState(false);
  const [cardPreview, setCardPreview] = useState(false);
  const [widePreview, setWidePreview] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);

  const dirty = Boolean(
    submission &&
    submission.state !== 'submitted' &&
    input &&
    JSON.stringify(normalizeComparableInput(input)) !== JSON.stringify(normalizeComparableInput(submission.input)),
  );
  useUnsavedChanges(dirty);

  const requestMedia = useCallback(<T,>(payload: unknown) => post<T>(path + '/media', payload), [path]);
  const loadCatalog = useCallback(() => post<{ skills: string[] }>(path, { action: 'skills' }), [path]);

  useEffect(() => {
    if (window.location.hash) return;
    let active = true;
    void post<Submission>(path, { action: 'read' })
      .then((next) => {
        if (active) {
          setSubmission(next);
          setInput(next.input);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [path]);

  async function open() {
    setBusy(true);
    setError('');
    try {
      const token = window.location.hash.slice(1);
      const next = await post<Submission>(path, token ? { action: 'open', token } : { action: 'read' });
      window.history.replaceState(null, '', window.location.pathname);
      setSubmission(next);
      setInput(next.input);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save(action: 'save' | 'submit') {
    if (!submission || !input) return;
    const isProject = submission.kind === 'project';
    const isReview = submission.kind === 'review';
    const profile =
      submission.kind === 'organizer' && input.organizerProfile
        ? organizerProfileInput.safeParse({
            ...input.organizerProfile,
            now: input.organizerProfile.now.filter((line) => line.trim()),
            previous: input.organizerProfile.previous.filter((line) => line.trim()),
          })
        : undefined;
    if (profile && !profile.success) {
      setError(profile.error.issues[0]?.message ?? '프로필 항목을 확인해 주세요.');
      setConfirmSubmit(false);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await post<Submission>(path, {
        action,
        version: submission.version,
        input: {
          name: input.name,
          description: input.description,
          links: input.links,
          ...(profile?.success ? { organizerProfile: profile.data } : {}),
          ...(!isReview ? { skills: input.skills, thumbnailId: input.thumbnailId } : {}),
          ...(isProject ? { title: input.title, pdfId: input.pdfId, images: input.images } : {}),
        },
      });
      setSubmission(next);
      setInput(next.input);
      setConfirmSubmit(false);
      if (action === 'save') setNotice('임시 저장했습니다.');
    } catch (reason) {
      setError((reason as Error).message);
      setConfirmSubmit(false);
    } finally {
      setBusy(false);
    }
  }

  const targetSummary =
    submission &&
    `${submission.cohort && submission.teamNumber ? `${submission.cohort}기 ${submission.teamNumber}조 · ` : ''}${submission.label}`;

  if (submission?.state === 'submitted') {
    return (
      <section className={`${adminStyles.admin} ${styles.entry}`} data-admin-workspace>
        <div className={`${adminStyles.card} ${styles.entryCard}`}>
          <div className={styles.brandRow}>
            <span className={styles.brandBadge}>
              <DNDLogo aria-hidden="true" />
            </span>
            <strong>DND 콘텐츠 제출</strong>
            <span className={adminStyles.pill} data-tone="success">
              승인 대기
            </span>
          </div>
          <h1>제출이 완료되었습니다</h1>
          <p className={styles.targetChip}>
            {submissionLabels[submission.kind]} · {targetSummary}
          </p>
          <p className={adminStyles.muted}>
            운영진이 제출된 내용을 검토한 뒤 홈페이지에 반영합니다. 추가 수정이 필요하면 링크를 전달한 운영진에게
            재발급을 요청해 주세요.
          </p>
          <div className={adminStyles.buttons}>
            <Link href="/" className={adminStyles.secondary}>
              DND 홈페이지로 이동 ↗
            </Link>
          </div>
        </div>
      </section>
    );
  }
  if (!submission || !input) {
    return (
      <section className={`${adminStyles.admin} ${styles.entry}`} data-admin-workspace>
        <div className={`${adminStyles.card} ${styles.entryCard}`}>
          <div className={styles.brandRow}>
            <span className={styles.brandBadge}>
              <DNDLogo aria-hidden="true" />
            </span>
            <strong>DND 콘텐츠 제출</strong>
          </div>
          <h1>콘텐츠 작성 시작하기</h1>
          <p className={adminStyles.muted}>
            발급받은 전용 링크로 프로젝트, 후기 또는 운영진 소개를 작성하고 우측 실시간 미리보기로 실제 화면을 바로
            확인할 수 있습니다. 작성 중 언제든 임시 저장이 가능합니다.
          </p>
          {error && (
            <p role="alert" className={adminStyles.error}>
              {error}
            </p>
          )}
          <button type="button" className={adminStyles.primary} disabled={busy} onClick={() => void open()}>
            {busy ? '링크 확인 중…' : '작성 시작'}
          </button>
        </div>
      </section>
    );
  }

  const kind = submission.kind;
  const mediaUrl = (asset: string) => path + '/media?asset=' + asset;
  const media = new Map(
    [input.thumbnailId, input.pdfId, ...(input.images ?? []).map((item) => item.mediaId)].flatMap((asset) =>
      asset ? [[asset, mediaUrl(asset)] as const] : [],
    ),
  );
  if (local) media.set(localMediaId, local);
  const originalOrganizer = submission.organizerPreview;
  const hasNewOrganizerPhoto =
    originalOrganizer && input.thumbnailId != null && input.thumbnailId !== originalOrganizer.thumbnailId;
  const draft = {
    ...input,
    mbti: input.organizerProfile?.mbti,
    details: [
      ...(input.organizerProfile ? organizerProfileDetails(input.organizerProfile) : []),
      ...(submission.organizerPreview?.shares ?? []).map((body) => ({ kind: 'share' as const, body })),
    ],
    legacyThumbnail: originalOrganizer?.thumbnailId == null ? originalOrganizer?.legacyThumbnail : undefined,
    emoji: (local && field === 'thumbnail') || hasNewOrganizerPhoto ? null : originalOrganizer?.emoji,
    position: input.position ?? undefined,
    name: input.name.trim() || '이름 미리보기',
    links: input.links.filter(({ kind, url }) => safeContentLink(kind, url)),
    thumbnailId: local && field === 'thumbnail' ? localMediaId : input.thumbnailId,
    pdfId: local && field === 'pdf' ? localMediaId : input.pdfId,
    images: local && field === 'gallery' ? [...(input.images ?? []), { mediaId: localMediaId }] : input.images,
  };
  const update = (changed: Partial<Submission['input']>) => {
    setInput((previous) => (previous ? { ...previous, ...changed } : previous));
    setNotice('');
  };
  const moveGalleryImage = (index: number, delta: -1 | 1) => {
    if (!input.images) return;
    const target = index + delta;
    if (target < 0 || target >= input.images.length) return;
    const nextImages = [...input.images];
    const [moved] = nextImages.splice(index, 1);
    nextImages.splice(target, 0, moved);
    update({ images: nextImages });
  };
  const canSubmit = Boolean(
    input.name.trim() && (kind !== 'review' || input.description.trim()) && (kind !== 'project' || input.title?.trim()),
  );
  const saveStatus =
    busy || uploading
      ? editorStatuses.busy
      : dirty
        ? editorStatuses.dirty
        : submission.savedAt
          ? ({ label: '임시 저장됨', tone: 'success' } as const)
          : editorStatuses.fresh;

  return (
    <section className={styles.main} data-admin-workspace>
      <header className={`${adminStyles.admin} ${styles.header}`}>
        <div className={styles.brandRow}>
          <span className={styles.brandBadge}>
            <DNDLogo aria-hidden="true" />
          </span>
          <span>DND 콘텐츠 제출</span>
          <span className={adminStyles.pill} data-tone="info">
            {submissionLabels[kind]}
          </span>
        </div>
        <h1>{targetSummary}</h1>
        <div className={styles.metaRow}>
          <span>마감 {formatSubmissionTime(submission.expiresAt)} (KST)</span>
          <span aria-hidden="true">·</span>
          <span>
            {submission.savedAt
              ? `마지막 저장 ${formatSubmissionTime(submission.savedAt)} (KST)`
              : '아직 저장된 변경이 없습니다.'}
          </span>
        </div>
      </header>

      <div className={`${adminStyles.admin} ${styles.mobileTabs}`} role="group" aria-label="작성 또는 미리보기">
        <div className={adminStyles.segmented}>
          <button type="button" aria-pressed={!mobilePreview} onClick={() => setMobilePreview(false)}>
            편집
          </button>
          <button type="button" aria-pressed={mobilePreview} onClick={() => setMobilePreview(true)}>
            미리보기
          </button>
        </div>
      </div>

      <div className={styles.columns} data-wide-preview={widePreview}>
        <section className={`${adminStyles.admin} ${styles.editor}`} data-mobile-hidden={mobilePreview}>
          <div className={`${adminStyles.editorBody} ${styles.editorFields}`}>
            <h2>콘텐츠 작성</h2>
            <fieldset disabled={busy || confirmSubmit}>
              <label>
                이름
                <input value={input.name} maxLength={160} onChange={(event) => update({ name: event.target.value })} />
              </label>
              {kind === 'project' && (
                <label>
                  한 줄 소개
                  <input
                    value={input.title ?? ''}
                    maxLength={300}
                    onChange={(event) => update({ title: event.target.value })}
                  />
                </label>
              )}
              <label>
                {kind === 'review' ? '후기 본문' : '소개'}
                <textarea
                  value={input.description}
                  rows={8}
                  maxLength={50000}
                  onChange={(event) => update({ description: event.target.value })}
                />
              </label>
              {kind === 'organizer' && input.organizerProfile && (
                <OrganizerProfileFields
                  profile={input.organizerProfile}
                  onChange={(organizerProfile) => update({ organizerProfile })}
                />
              )}
              {kind !== 'review' && (
                <SkillTagPicker
                  value={input.skills ?? []}
                  loadCatalog={loadCatalog}
                  onChange={(skills) => update({ skills })}
                />
              )}

              <div className={adminStyles.linkFields}>
                <div className={adminStyles.linkFieldsHeader}>
                  <h3>공개 링크</h3>
                  {input.links.length < 50 && (
                    <button
                      type="button"
                      onClick={() => update({ links: [...input.links, { kind: 'link', url: '' }] })}
                    >
                      ＋ 링크 추가
                    </button>
                  )}
                </div>
                {input.links.length > 0 ? (
                  <ul className={adminStyles.linkRows}>
                    {input.links.map((link, index) => (
                      <li key={index} className={styles.linkRow}>
                        <select
                          aria-label={`링크 ${index + 1} 종류`}
                          value={link.kind}
                          onChange={(event) =>
                            update({
                              links: input.links.map((item, pos) =>
                                pos === index ? { ...item, kind: event.target.value as typeof link.kind } : item,
                              ),
                            })
                          }
                        >
                          {linkKinds
                            .filter((value) => value !== 'email')
                            .map((value) => (
                              <option key={value} value={value}>
                                {linkLabels[value]}
                              </option>
                            ))}
                        </select>
                        <input
                          aria-label={`링크 ${index + 1} 주소`}
                          type="url"
                          value={link.url}
                          maxLength={2048}
                          placeholder="https://"
                          onChange={(event) =>
                            update({
                              links: input.links.map((item, pos) =>
                                pos === index ? { ...item, url: event.target.value } : item,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          className={adminStyles.danger}
                          aria-label={`링크 ${index + 1} 삭제`}
                          onClick={() => update({ links: input.links.filter((_, pos) => pos !== index) })}
                        >
                          삭제
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={adminStyles.muted}>GitHub, 서비스 주소, 블로그 등 공개 링크를 추가할 수 있습니다.</p>
                )}
              </div>

              {kind !== 'review' && (
                <div className={adminStyles.mediaArea}>
                  <h3>첨부 파일</h3>

                  <div className={adminStyles.mediaSlot}>
                    <div className={adminStyles.mediaSlotHeading}>
                      <h4>대표 이미지</h4>
                      <button type="button" disabled={uploading} onClick={() => setField('thumbnail')}>
                        {input.thumbnailId ? '대표 이미지 변경' : '대표 이미지 선택'}
                      </button>
                    </div>
                    {input.thumbnailId && (
                      <div className={adminStyles.mediaRow}>
                        <div className={adminStyles.mediaFile}>
                          <Image
                            unoptimized
                            src={mediaUrl(input.thumbnailId)}
                            width={72}
                            height={56}
                            alt="첨부된 대표 이미지"
                          />
                          <div>
                            <span>대표 이미지 첨부됨</span>
                            <small>미리보기에서 표시 비율을 확인하세요</small>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={adminStyles.danger}
                          onClick={() => update({ thumbnailId: null })}
                        >
                          대표 이미지 제거
                        </button>
                      </div>
                    )}
                  </div>

                  {kind === 'project' && (
                    <>
                      <div className={adminStyles.mediaSlot}>
                        <div className={adminStyles.mediaSlotHeading}>
                          <h4>
                            갤러리 이미지 <small>({input.images?.length ?? 0}/50)</small>
                          </h4>
                          <button
                            type="button"
                            disabled={uploading || (input.images?.length ?? 0) >= 50}
                            onClick={() => setField('gallery')}
                          >
                            ＋ 갤러리 이미지 선택
                          </button>
                        </div>
                        {input.images && input.images.length > 0 && (
                          <ul className={adminStyles.mediaRows}>
                            {input.images.map((entry, index) => {
                              const previewSrc = entry.mediaId ? mediaUrl(entry.mediaId) : (entry.legacyUrl ?? '');
                              const total = input.images?.length ?? 0;
                              return (
                                <li key={entry.mediaId ?? entry.legacyUrl ?? index} className={adminStyles.mediaRow}>
                                  <div className={adminStyles.mediaFile}>
                                    {previewSrc && (
                                      <Image
                                        unoptimized
                                        src={previewSrc}
                                        width={72}
                                        height={56}
                                        alt={`첨부된 갤러리 이미지 ${index + 1}`}
                                      />
                                    )}
                                    <div>
                                      <span>갤러리 이미지 {index + 1}</span>
                                    </div>
                                  </div>
                                  <div className={styles.mediaActions}>
                                    <button
                                      type="button"
                                      disabled={index === 0}
                                      aria-label={`갤러리 이미지 ${index + 1} 위로 이동`}
                                      onClick={() => moveGalleryImage(index, -1)}
                                    >
                                      ↑
                                    </button>
                                    <button
                                      type="button"
                                      disabled={index === total - 1}
                                      aria-label={`갤러리 이미지 ${index + 1} 아래로 이동`}
                                      onClick={() => moveGalleryImage(index, 1)}
                                    >
                                      ↓
                                    </button>
                                    <button
                                      type="button"
                                      className={adminStyles.danger}
                                      onClick={() =>
                                        update({ images: input.images?.filter((_, pos) => pos !== index) })
                                      }
                                    >
                                      갤러리 이미지 {index + 1} 제거
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      <div className={adminStyles.mediaSlot}>
                        <div className={adminStyles.mediaSlotHeading}>
                          <h4>발표 PDF</h4>
                          <button type="button" disabled={uploading} onClick={() => setField('pdf')}>
                            {input.pdfId ? '발표 PDF 변경' : '발표 PDF 선택'}
                          </button>
                        </div>
                        {input.pdfId && (
                          <div className={adminStyles.mediaRow}>
                            <div className={adminStyles.mediaFile}>
                              <span className={adminStyles.pdfIcon} aria-hidden="true">
                                PDF
                              </span>
                              <div>
                                <a href={mediaUrl(input.pdfId)} target="_blank" rel="noreferrer">
                                  첨부된 발표 PDF 열기 ↗
                                </a>
                              </div>
                            </div>
                            <button
                              type="button"
                              className={adminStyles.danger}
                              onClick={() => update({ pdfId: null })}
                            >
                              PDF 제거
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {field && (
                    <div className={styles.uploadContainer}>
                      <div className={styles.uploadHeader}>
                        <strong>{attachments[field]} 업로드</strong>
                        <button type="button" className={adminStyles.quiet} onClick={() => setField(undefined)}>
                          닫기
                        </button>
                      </div>
                      <MediaPanel
                        key={field}
                        mime={field === 'pdf' ? 'application/pdf' : 'image/webp'}
                        requestMedia={requestMedia}
                        onBusy={setUploading}
                        onLocalPreview={setLocal}
                        onAttach={(asset) => {
                          if (field === 'thumbnail') update({ thumbnailId: asset });
                          if (field === 'pdf') update({ pdfId: asset });
                          if (field === 'gallery') update({ images: [...(input.images ?? []), { mediaId: asset }] });
                          setField(undefined);
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </fieldset>

            {!canSubmit && (
              <p className={adminStyles.muted}>
                제출에 필요한 이름과 {kind === 'project' ? '한 줄 소개' : kind === 'review' ? '후기 본문' : '기본 정보'}
                를 입력하면 제출 버튼이 활성화됩니다.
              </p>
            )}
          </div>

          <EditorActionBar
            status={saveStatus}
            feedback={error ? { message: error, error: true } : notice ? { message: notice } : undefined}
          >
            {confirmSubmit ? (
              <>
                <span className={styles.confirmPrompt}>제출하면 작성이 종료되고 운영진 승인 대기로 이동합니다.</span>
                <button type="button" disabled={busy} onClick={() => setConfirmSubmit(false)}>
                  계속 작성
                </button>
                <button
                  type="button"
                  className={adminStyles.primary}
                  disabled={busy}
                  onClick={() => void save('submit')}
                >
                  {busy ? '제출 중…' : '제출 확정'}
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={busy || uploading} onClick={() => void save('save')}>
                  {busy ? '저장 중…' : '임시 저장'}
                </button>
                <button
                  type="button"
                  className={adminStyles.primary}
                  disabled={busy || uploading || !canSubmit}
                  onClick={() => setConfirmSubmit(true)}
                >
                  제출
                </button>
              </>
            )}
          </EditorActionBar>
        </section>

        <section className={styles.preview} data-mobile-hidden={!mobilePreview}>
          <div className={`${adminStyles.admin} ${styles.previewHeader}`}>
            <h2>실시간 미리보기</h2>
            <div className={styles.row}>
              <button
                type="button"
                className={styles.expandPreview}
                aria-pressed={widePreview}
                onClick={() => setWidePreview(!widePreview)}
              >
                {widePreview ? '편집과 함께 보기' : '넓게 보기'}
              </button>
              {kind !== 'review' && (
                <button type="button" onClick={() => setCardPreview(!cardPreview)}>
                  {cardPreview ? '상세 보기' : '목록 카드 보기'}
                </button>
              )}
            </div>
          </div>
          <div
            className={styles.publicContent}
            onClickCapture={(event) => {
              if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
            }}
          >
            <SubmissionPreview submission={submission} draft={draft} media={media} card={cardPreview} />
          </div>
        </section>
      </div>
    </section>
  );
}
