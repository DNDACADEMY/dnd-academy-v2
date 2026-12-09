'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';

import { homeInput, type HomeInput, type HomeWorkspace } from '@/lib/cms/home-contract';

import { adminRequest } from './admin-request';
import { EditorActionBar, editorStatuses } from './editor-action-bar';
import { FaqEditor, type FaqDraft } from './home/faq-editor';
import { ProjectEditor } from './home/project-editor';
import { SponsorEditor } from './home/sponsor-editor';
import { Statistics } from './home/statistics';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

const tabs = { faqs: 'FAQ', sponsors: '후원사', projectIds: '프로젝트 슬라이더', stats: '누적 실적' } as const;
type Tab = keyof typeof tabs;
type HomeDraft = Omit<HomeInput, 'faqs'> & { faqs: FaqDraft[] };

function homeValidationMessage(path: readonly PropertyKey[]) {
  const [section, index, field] = path;
  if (section === 'faqs' && typeof index === 'number') {
    const label = field === 'question' ? '질문' : field === 'answer' ? '답변' : '항목';
    return `FAQ ${index + 1}번 항목의 ${label}을(를) 확인해 주세요.`;
  }
  if (section === 'sponsors' && typeof index === 'number') {
    const label =
      field === 'name'
        ? '이름'
        : field === 'mediaId' || field === 'legacyImage'
          ? '로고 이미지'
          : field === 'link'
            ? '링크 주소'
            : '항목';
    return `후원사 ${index + 1}번 항목의 ${label}을(를) 확인해 주세요.`;
  }
  if (section === 'sponsorInfo') {
    return field === 'contactUrl'
      ? '후원 문의 링크 주소(http/https)를 확인해 주세요.'
      : '후원 안내 문구를 입력해 주세요.';
  }
  if (section === 'projectIds') return '프로젝트 슬라이더 선택 항목을 확인해 주세요.';
  if (section === 'stats') return '누적 실적 숫자 및 기준일 형식을 확인해 주세요.';
  return '필수 항목, 링크 주소, 후원사 로고를 확인해 주세요.';
}

export default function HomePanel({ initial, cohortNumber }: { initial: HomeWorkspace | null; cohortNumber?: number }) {
  if (!initial) {
    return (
      <section className={styles.card}>
        <h1>홈 화면 관리</h1>
        <p>기존 홈페이지 콘텐츠 이관이 필요합니다.</p>
      </section>
    );
  }
  return <Editor initial={initial} cohortNumber={cohortNumber} />;
}

function Editor({ initial, cohortNumber }: { initial: HomeWorkspace; cohortNumber?: number }) {
  const [workspace, setWorkspace] = useState(initial);
  const nextFaqId = useRef(initial.input.faqs.length);
  const [input, setInput] = useState<HomeDraft>(() => ({
    ...initial.input,
    faqs: initial.input.faqs.map((row, editorId) => ({ ...row, editorId })),
  }));
  const [expandedFaqs, setExpandedFaqs] = useState<ReadonlySet<number>>(() => new Set());
  const [tab, setTab] = useState<Tab>('faqs');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useUnsavedChanges(dirty);

  function change(update: Partial<HomeDraft>) {
    setInput((previous) => ({ ...previous, ...update }));
    setDirty(true);
    setError('');
    setNotice('');
  }

  function toggleFaq(id: number) {
    setExpandedFaqs((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addFaq() {
    const editorId = nextFaqId.current++;
    change({ faqs: [...input.faqs, { editorId, question: '', answer: '', visible: true }] });
    setExpandedFaqs((previous) => new Set([...previous, editorId]));
  }

  async function submit(action: 'save' | 'publish' | 'save-and-publish') {
    setNotice('');
    setError('');
    const valid = homeInput.safeParse(input);
    if (!valid.success) {
      const issuePath = valid.error.issues[0]?.path ?? [];
      const [field, index] = issuePath;
      const invalidFaq = field === 'faqs' && typeof index === 'number' ? input.faqs[index] : undefined;
      if (invalidFaq) setExpandedFaqs((previous) => new Set([...previous, invalidFaq.editorId]));
      setTab(field === 'sponsorInfo' ? 'sponsors' : field && field in tabs ? (field as Tab) : tab);
      setError(homeValidationMessage(issuePath));
      return;
    }
    setBusy(true);
    try {
      let current = workspace;
      if (action === 'save' || action === 'save-and-publish') {
        current = await adminRequest<HomeWorkspace>('home', {
          action: 'save',
          revisionId: current.revisionId,
          input: valid.data,
        });
      }
      if (action === 'publish' || action === 'save-and-publish') {
        current = await adminRequest<HomeWorkspace>('home', {
          action: 'publish',
          revisionId: current.revisionId,
        });
      }
      setWorkspace(current);
      setInput({
        ...current.input,
        faqs: current.input.faqs.map((row, index) => ({
          ...row,
          editorId: input.faqs[index]?.editorId ?? nextFaqId.current++,
        })),
      });
      setDirty(false);
      setNotice(action === 'save' ? '홈 초안을 저장했습니다.' : '홈에 게시했습니다.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const status = busy
    ? editorStatuses.busy
    : dirty
      ? editorStatuses.dirty
      : workspace.revisionId === workspace.publishedId
        ? editorStatuses.published
        : workspace.publishedId != null
          ? editorStatuses.changedDraft
          : editorStatuses.draft;

  return (
    <section>
      <div className={styles.pageHeading}>
        <div>
          <h1>홈 화면 관리</h1>
          <p>네 섹션을 편집하고, 저장한 초안을 미리 본 뒤 홈에 게시하세요.</p>
        </div>
        <Link
          href={cohortNumber ? `/admin/home-preview?cohortNumber=${cohortNumber}` : '/admin/home-preview'}
          className={styles.secondary}
          target="_blank"
        >
          저장한 초안 미리보기 ↗
        </Link>
      </div>
      <div className={styles.card}>
        <div className={styles.tabs} aria-label="홈 섹션">
          {(Object.entries(tabs) as [Tab, string][]).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}>
              {label}
            </button>
          ))}
        </div>
        <fieldset className={styles.editorBody} disabled={busy}>
          {tab === 'faqs' && (
            <FaqEditor
              rows={input.faqs}
              expanded={expandedFaqs}
              onToggle={toggleFaq}
              onAdd={addFaq}
              onChange={(faqs) => change({ faqs })}
            />
          )}
          {tab === 'sponsors' && (
            <SponsorEditor sponsors={input.sponsors} sponsorInfo={input.sponsorInfo} onChange={change} />
          )}
          {tab === 'projectIds' && (
            <ProjectEditor
              projectIds={input.projectIds}
              automaticProjects={input.automaticProjects}
              onChange={change}
            />
          )}
          {tab === 'stats' && <Statistics rows={input.stats} onChange={(stats) => change({ stats })} />}
        </fieldset>
        <EditorActionBar
          status={status}
          feedback={error ? { message: error, error: true } : notice ? { message: notice } : undefined}
        >
          <button type="button" disabled={busy || !dirty} onClick={() => void submit('save')}>
            초안 저장
          </button>
          {dirty && (
            <button
              type="button"
              className={styles.primary}
              disabled={busy}
              onClick={() => {
                if (window.confirm('변경 사항을 저장하고 바로 홈에 게시할까요?')) void submit('save-and-publish');
              }}
            >
              저장 후 게시
            </button>
          )}
          <button
            type="button"
            className={dirty ? styles.secondary : styles.primary}
            disabled={busy || dirty || workspace.publishedId === workspace.revisionId}
            onClick={() => {
              if (window.confirm('저장한 홈 초안을 게시할까요?')) void submit('publish');
            }}
          >
            홈 게시
          </button>
        </EditorActionBar>
      </div>
    </section>
  );
}
