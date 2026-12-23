import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCachedJwks, resetJwksCache } from './supabase-jwks';

afterEach(() => {
  resetJwksCache();
  vi.useRealTimers();
});

describe('getCachedJwks', () => {
  it('caches JWKS within TTL and deduplicates concurrent fetches', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ keys: [{ kid: 'k1', kty: 'EC' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const [first, second] = await Promise.all([
      getCachedJwks('https://example.supabase.co/', fetcher),
      getCachedJwks('https://example.supabase.co/', fetcher),
    ]);
    const third = await getCachedJwks('https://example.supabase.co/', fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      'https://example.supabase.co/auth/v1/.well-known/jwks.json',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
    expect(first).toEqual({ keys: [{ kid: 'k1', kty: 'EC' }] });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('refetches after TTL expires and returns undefined on failure without caching errors', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [{ kid: 'k1', kty: 'EC' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [{ kid: 'k2', kty: 'EC' }] }), { status: 200 }));

    expect(await getCachedJwks('https://example.supabase.co', fetcher)).toEqual({
      keys: [{ kid: 'k1', kty: 'EC' }],
    });

    vi.advanceTimersByTime(10 * 60 * 1000 + 1);
    expect(await getCachedJwks('https://example.supabase.co', fetcher)).toBeUndefined();
    expect(await getCachedJwks('https://example.supabase.co', fetcher)).toEqual({
      keys: [{ kid: 'k2', kty: 'EC' }],
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
