import type { SQL } from 'drizzle-orm';

import { reserveAdminLogin } from './admin-login-limit';
import { cmsDb } from './db';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (original) => ({
  ...(await original<typeof import('./db')>()),
  cmsDb: vi.fn<typeof cmsDb>(),
}));

const request = (ip: string) => new Headers({ 'x-vercel-forwarded-for': ip, 'x-forwarded-for': '198.51.100.1' });

type RecordedCall = { network_digest: string | null; pair_digest: string | null; account_digest: string | null };
let calls: RecordedCall[] = [];

function sqlParams(query: SQL) {
  return query.queryChunks.filter(
    (chunk): chunk is string | number => typeof chunk === 'string' || typeof chunk === 'number',
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('DND_SUPABASE_SERVICE_KEY', 'synthetic-key');
  vi.mocked(cmsDb).mockReturnValue({
    transaction: async (callback: (tx: { execute: (query: SQL) => Promise<unknown[]> }) => Promise<boolean>) => {
      const recorded: RecordedCall = { network_digest: null, pair_digest: null, account_digest: null };
      const result = await callback({
        execute: async (query: SQL) => {
          const [scope, digest] = sqlParams(query);
          if (scope === 'network' && typeof digest === 'string') recorded.network_digest = digest;
          if (scope === 'network_account' && typeof digest === 'string') recorded.pair_digest = digest;
          if (scope === 'account' && typeof digest === 'string') recorded.account_digest = digest;
          return [{ scope }];
        },
      });
      calls.push(recorded);
      return result;
    },
  } as unknown as ReturnType<typeof cmsDb>);
});
afterEach(() => vi.unstubAllEnvs());

it('groups IPv6 addresses by network and account aliases by case without sending plaintext', async () => {
  await reserveAdminLogin('Admin@example.com', request('2001:db8:abcd:1::1'));
  await reserveAdminLogin('admin@example.com', request('2001:0db8:abcd:0001:abcd::999'));
  await reserveAdminLogin('admin@example.com', request('2001:db8:abcd:2::1'));
  const [first, sameNetwork, otherNetwork] = calls;
  expect(first).toEqual(sameNetwork);
  expect(first?.network_digest).toMatch(/^[a-f0-9]{64}$/);
  expect(first?.pair_digest).toMatch(/^[a-f0-9]{64}$/);
  expect(first?.account_digest).toMatch(/^[a-f0-9]{64}$/);
  expect(otherNetwork?.network_digest).not.toEqual(first?.network_digest);
  expect(otherNetwork?.pair_digest).not.toEqual(first?.pair_digest);
  expect(otherNetwork?.account_digest).toEqual(first?.account_digest);
});

it('treats IPv4-mapped IPv6 as the same client network as IPv4', async () => {
  await reserveAdminLogin('admin@example.com', request('198.51.100.1'));
  await reserveAdminLogin('admin@example.com', request('::ffff:198.51.100.1'));
  expect(calls[0]).toEqual(calls[1]);
});

it('uses only the account limiter when no trusted single address is available', async () => {
  await reserveAdminLogin('admin@example.com', request('198.51.100.1, 198.51.100.2'));
  vi.stubEnv('VERCEL', '');
  await reserveAdminLogin('admin@example.com', request('198.51.100.1'));
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0]).toEqual({
    network_digest: null,
    pair_digest: null,
    account_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});
