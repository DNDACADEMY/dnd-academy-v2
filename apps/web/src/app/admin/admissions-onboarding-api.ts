import type { OnboardingRequest, OnboardingWorkspace } from '@/lib/cms/onboarding-contract';

export async function readOnboarding(cohortId: number, signal?: AbortSignal): Promise<OnboardingWorkspace> {
  const response = await fetch(`/api/admin/admissions/onboarding?cohortId=${cohortId}`, {
    cache: 'no-store',
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? '온보딩 현황을 불러오지 못했습니다.');
  }
  return data as OnboardingWorkspace;
}

export async function mutateOnboarding<T = Record<string, unknown>>(payload: OnboardingRequest): Promise<T> {
  const response = await fetch('/api/admin/admissions/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? '요청을 처리하지 못했습니다.');
  }
  return data as T;
}
