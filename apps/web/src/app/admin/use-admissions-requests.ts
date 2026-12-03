import { useState } from 'react';

import type { AdmissionsMutation, AdmissionsWriteResult } from '@/lib/cms/admissions-contract';

import { saveAdmissionChanges } from './admissions-api';

type Refresh = () => Promise<void>;
type AdmissionSave = AdmissionsMutation | (() => Promise<AdmissionsMutation | undefined>);

type Feedback =
  | { kind: 'success' | 'error'; message: string }
  | { kind: 'refresh-error'; message: string; refresh: Refresh };

function savedMessage(result: AdmissionsWriteResult) {
  if (result.outcome === 'duplicate') return '이미 등록되어 있습니다.';
  if (result.changed === 0) return '변경 없음';
  return result.changed === undefined ? '저장했습니다.' : `${result.changed}건을 반영했습니다.`;
}

export function useAdmissionsRequests() {
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const disabled = busy || feedback?.kind === 'refresh-error';

  async function refreshAfterSave(refresh: Refresh, message: string) {
    try {
      await refresh();
      setFeedback({ kind: 'success', message });
    } catch {
      setFeedback({ kind: 'refresh-error', message, refresh });
    }
  }

  async function run(request: () => Promise<void | false>) {
    if (disabled) return false;
    setBusy(true);
    setFeedback(undefined);
    try {
      return (await request()) !== false;
    } catch (error) {
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '요청을 처리하지 못했습니다.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function save(request: AdmissionSave, refresh?: (result: AdmissionsWriteResult) => Promise<void>) {
    return run(async () => {
      const payload = typeof request === 'function' ? await request() : request;
      if (!payload) return false;
      const result = await saveAdmissionChanges(payload);
      const message = savedMessage(result);
      if (refresh) await refreshAfterSave(() => refresh(result), message);
      else setFeedback({ kind: 'success', message });
    });
  }

  async function retryRefresh() {
    if (busy || feedback?.kind !== 'refresh-error') return;
    setBusy(true);
    try {
      await refreshAfterSave(feedback.refresh, feedback.message);
    } finally {
      setBusy(false);
    }
  }

  function clearFeedback() {
    setFeedback((previous) => (previous?.kind === 'refresh-error' ? previous : undefined));
  }

  return { busy, disabled, feedback, clearFeedback, run, save, retryRefresh };
}

export type AdmissionsRequests = ReturnType<typeof useAdmissionsRequests>;
