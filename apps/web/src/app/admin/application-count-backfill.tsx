'use client';

import { useState } from 'react';

import {
  type ApplicationCountBackfillPreview,
  type DeveloperPosition,
  developerPositions,
} from '@/lib/cms/application-count-contract';

import styles from './styles.module.scss';

const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });

export function ApplicationCountBackfill({ ordinal, onSaved }: { ordinal: number; onSaved: () => void }) {
  const [preview, setPreview] = useState<ApplicationCountBackfillPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function run(action: 'preview' | 'apply') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/admissions/counts/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ordinal, ...(action === 'apply' ? { receipt: preview?.receipt } : {}) }),
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message);
      if (action === 'preview') setPreview(payload);
      else {
        setPreview(undefined);
        setMessage(payload.saved ? `${payload.saved}개 시간의 집계를 저장했습니다.` : '이미 저장된 시간입니다.');
        onSaved();
      }
    } catch (error) {
      setPreview(undefined);
      setError((error as Error).message || '과거 집계를 불러오지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={styles.card}>
      <summary>과거 집계 채우기</summary>
      <div className={styles.buttons}>
        <button type="button" disabled={busy} onClick={() => void run('preview')}>
          미리보기
        </button>
        {preview?.receipt && (
          <button type="button" disabled={busy} onClick={() => void run('apply')}>
            빈 집계 {preview.pending}건 저장
          </button>
        )}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {preview && (
        <>
          <p>
            저장 대상 {preview.pending}시간 · 기존 집계 {preview.existing}시간
          </p>
          {preview.from && preview.to && (
            <p>
              {kst.format(new Date(preview.from))}부터 {kst.format(new Date(preview.to))}까지 (KST)
            </p>
          )}
          {preview.latest && (
            <p>
              마지막 대상 시각의 누적 접수 · 디자이너 {preview.latest.designer}건
              {(Object.entries(preview.latest.positions) as [DeveloperPosition, number][]).map(([position, count]) => (
                <span key={position}>
                  {' '}
                  · {developerPositions[position]} {count}건
                </span>
              ))}
              {preview.latest.unclassified > 0 && <span> · 미분류 {preview.latest.unclassified}건</span>}
            </p>
          )}
        </>
      )}
    </details>
  );
}
