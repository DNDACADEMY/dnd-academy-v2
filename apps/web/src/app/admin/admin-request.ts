export class AdminRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function adminGet<T>(
  path: string,
  options?: { signal?: AbortSignal; fallbackMessage?: string },
): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store',
    signal: options?.signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new AdminRequestError(
      data?.message ?? options?.fallbackMessage ?? '요청을 처리하지 못했습니다.',
      data?.code,
      response.status,
    );
  }
  return data as T;
}

export async function adminRequest<T>(
  resource:
    | 'admissions'
    | 'content'
    | 'content/preview'
    | 'content/projects'
    | 'content/skills'
    | 'media'
    | 'home'
    | 'submissions'
    | 'recruitment-controls',
  payload: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/admin/${resource}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal,
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new AdminRequestError(
      data?.message ??
        (response.status === 409 ? '중복된 행 또는 직군 충돌이 있습니다.' : '요청을 처리하지 못했습니다.'),
      data?.code,
      response.status,
    );
  return data as T;
}
