'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import {
  cohortRecruitmentRequest,
  type CohortRecruitmentRequest,
  type RecruitmentControls,
} from '@/lib/cms/recruitment-contract';

import { adminRequest } from './admin-request';
import { EditorActionBar, editorStatuses } from './editor-action-bar';
import { useUnsavedChanges } from './use-unsaved-changes';

import styles from './styles.module.scss';

function asKstInput(value: string) {
  return new Date(Date.parse(value) + 9 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

function fromKstInput(value: string) {
  return value ? `${value.length === 16 ? `${value}:00` : value}+09:00` : '';
}

export function RecruitmentControlsPanel({
  initial,
  cohortId,
  initialActiveCohortId,
}: {
  initial: RecruitmentControls | null;
  cohortId: number;
  initialActiveCohortId: number | null;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [activeCohortId, setActiveCohortId] = useState(initialActiveCohortId);
  const active = activeCohortId === cohortId;
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useUnsavedChanges(dirty);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();
    const parsed = cohortRecruitmentRequest.safeParse({
      action: 'save',
      version: saved?.version ?? null,
      input: {
        cohortId,
        applicationMode: text('application-mode'),
        startsAt: fromKstInput(text('starts-at')),
        endsAt: fromKstInput(text('ends-at')),
        developerUrl: text('developer-url') || null,
        designerUrl: text('designer-url') || null,
        notificationUrl: text('notification-url'),
        passboardMode: text('passboard-mode'),
      },
    });
    setNotice('');
    if (!parsed.success) {
      setError(
        '마감 시각은 시작 시각 이후로 설정하고, 지원하기를 사용할 때는 HTTPS 지원 폼을 하나 이상 입력해 주세요.',
      );
      return;
    }
    await submit(parsed.data);
  }

  async function submit(request: CohortRecruitmentRequest) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setSaved(await adminRequest<RecruitmentControls>('recruitment-controls', request));
      if (request.action === 'activate') {
        setActiveCohortId(cohortId);
        setNotice('홈페이지와 접수 집계·Slack 모집 요약의 대상 기수를 변경했습니다.');
      } else {
        setDirty(false);
        setNotice('모집 설정을 저장했습니다.');
      }
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : '모집 설정을 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function activate() {
    if (!saved || dirty || active) return;
    if (!window.confirm(`${saved.cohort}기를 홈페이지와 접수 집계·Slack 모집 요약에 사용할까요?`)) return;
    void submit({ action: 'activate', cohortId, version: saved.version, activeCohortId });
  }

  return (
    <section className={styles.card}>
      <div className={styles.cardHeading}>
        <div>
          <h2>모집 기간과 지원 폼</h2>
          <p>
            {active
              ? '홈페이지와 접수 집계·Slack 모집 요약에 사용 중입니다.'
              : '이 기수의 모집 설정을 미리 저장할 수 있습니다.'}
          </p>
        </div>
      </div>
      <form
        key={saved?.version ?? 'new'}
        onSubmit={save}
        onChange={() => {
          setDirty(true);
          setNotice('');
          setError('');
        }}
      >
        <fieldset className={`${styles.homeFields} ${styles.editorBody}`} disabled={busy}>
          <section className={styles.mediaSlot} aria-label="지원하기 설정">
            <h3>지원하기</h3>
            <label>
              지원 버튼 노출
              <select name="application-mode" defaultValue={saved?.applicationMode ?? 'auto'}>
                <option value="auto">접수 일정에 따라 지원하기 / 알림 표시</option>
                <option value="open">지원하기 항상 표시</option>
                <option value="notify">알림 신청만 표시</option>
                <option value="hidden">지원하기와 알림 모두 숨김</option>
              </select>
            </label>
            <div className={styles.grid}>
              <label>
                접수 시작 (KST){' '}
                <input
                  type="datetime-local"
                  step={1}
                  name="starts-at"
                  required
                  defaultValue={saved ? asKstInput(saved.startsAt) : ''}
                />
              </label>
              <label>
                접수 마감 (KST){' '}
                <input
                  type="datetime-local"
                  step={1}
                  name="ends-at"
                  required
                  defaultValue={saved ? asKstInput(saved.endsAt) : ''}
                />
              </label>
            </div>
            <label>
              디자이너 지원 폼{' '}
              <input
                name="designer-url"
                type="url"
                maxLength={2048}
                placeholder="https://…"
                defaultValue={saved?.designerUrl ?? ''}
              />
            </label>
            <label>
              개발자 지원 폼{' '}
              <input
                name="developer-url"
                type="url"
                maxLength={2048}
                placeholder="https://…"
                defaultValue={saved?.developerUrl ?? ''}
              />
            </label>
            <p className={styles.muted}>비워 둔 직군은 지원 창에 표시되지 않습니다.</p>
            <label>
              알림 신청 폼{' '}
              <input
                name="notification-url"
                type="url"
                maxLength={2048}
                required
                defaultValue={saved?.notificationUrl ?? ''}
              />
            </label>
          </section>
          <section className={styles.mediaSlot} aria-label="합격자 조회 설정">
            <h3>합격자 조회</h3>
            <label>
              Passboard 버튼 노출
              <select name="passboard-mode" defaultValue={saved?.passboardMode ?? 'auto'}>
                <option value="auto">발표가 열리면 표시</option>
                <option value="visible">링크 항상 표시</option>
                <option value="hidden">숨김</option>
              </select>
            </label>
            <p className={styles.muted}>
              자동 노출은 표시 기수의 현재 발표가 열렸을 때 적용됩니다. 링크 노출과 실제 결과 공개는 각각 관리합니다.
            </p>
          </section>
        </fieldset>
        <EditorActionBar
          status={
            busy
              ? editorStatuses.busy
              : dirty
                ? editorStatuses.dirty
                : active
                  ? { label: '홈페이지 모집 기수', tone: 'success' }
                  : { label: saved ? '저장된 모집 설정' : '모집 설정 미등록', tone: 'neutral' }
          }
          feedback={error ? { message: error, error: true } : notice ? { message: notice } : undefined}
        >
          {!active && (
            <button type="button" onClick={activate} disabled={busy || dirty || !saved}>
              이 기수를 모집에 사용
            </button>
          )}
          <button type="submit" className={styles.primary} disabled={busy || (!dirty && !!saved)}>
            모집 설정 저장
          </button>
        </EditorActionBar>
      </form>
    </section>
  );
}
