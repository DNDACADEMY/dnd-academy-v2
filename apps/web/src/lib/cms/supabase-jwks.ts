import type { JWK } from '@supabase/supabase-js';

export type CachedJwks = { keys: JWK[] };

const JWKS_TTL_MS = 10 * 60 * 1000;

let cached: { url: string; jwks: CachedJwks; expiresAt: number } | null = null;
let inflight: { url: string; promise: Promise<CachedJwks | undefined> } | null = null;

function jwksEndpoint(supabaseUrl: string) {
  return `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
}

export async function getCachedJwks(
  supabaseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<CachedJwks | undefined> {
  const now = Date.now();
  if (cached && cached.url === supabaseUrl && cached.expiresAt > now) {
    return cached.jwks;
  }
  if (inflight && inflight.url === supabaseUrl) {
    return inflight.promise;
  }

  const promise = (async (): Promise<CachedJwks | undefined> => {
    try {
      const response = await fetcher(jwksEndpoint(supabaseUrl), {
        method: 'GET',
        cache: 'no-store',
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as { keys?: unknown };
      if (!Array.isArray(body?.keys) || body.keys.length === 0) return undefined;
      const jwks: CachedJwks = { keys: body.keys as JWK[] };
      cached = { url: supabaseUrl, jwks, expiresAt: Date.now() + JWKS_TTL_MS };
      return jwks;
    } catch {
      return undefined;
    } finally {
      if (inflight?.url === supabaseUrl) inflight = null;
    }
  })();

  inflight = { url: supabaseUrl, promise };
  return promise;
}

export function resetJwksCache() {
  cached = null;
  inflight = null;
}
