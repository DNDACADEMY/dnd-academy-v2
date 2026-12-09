import { randomBytes } from 'node:crypto';

import { cmsDb } from './db';
import { encryptIdentity } from './identity';
import { checkApplicant, currentEvent, options } from './public-admissions';

vi.mock('server-only', () => ({}));
vi.mock('./db', async (original) => ({
  ...(await original<typeof import('./db')>()),
  cmsDb: vi.fn<typeof cmsDb>(),
}));

const origin = 'https://passboard.example.com';
const validIdentity = { name: '가상 지원자', email: 'fake@example.com' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DND_PASSBOARD_ORIGINS', origin);
  vi.stubEnv('DND_APP_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  vi.stubEnv('DND_APP_SEARCH_KEY', randomBytes(32).toString('base64'));
});
afterEach(() => vi.unstubAllEnvs());

function post(body: object) {
  return new Request('https://web.example.com/event/7/applicant/status/check', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function mockCheckTx(options: { hits?: number; open?: boolean; match?: { nameCiphertext: string; status: string } }) {
  const execute = vi.fn<() => Promise<unknown[]>>().mockResolvedValueOnce([{ hits: options.hits ?? 1 }]);
  const forLock = vi
    .fn<() => Promise<unknown[]>>()
    .mockResolvedValue(
      options.open === undefined ? [] : [{ id: 7, cohortId: 42, name: '가상 발표', open: options.open }],
    );
  const limit = vi.fn<() => Promise<unknown[]>>().mockResolvedValue(options.match ? [options.match] : []);
  const tx = {
    delete: () => ({ where: async () => undefined }),
    execute,
    select: () => ({
      from: () => ({
        where: () => ({ for: forLock }),
        innerJoin: () => ({
          where: () => ({ limit }),
        }),
      }),
    }),
  };
  const transaction = vi.fn<(cb: (t: typeof tx) => Promise<unknown>) => Promise<unknown>>((cb) => cb(tx));
  vi.mocked(cmsDb).mockReturnValue({ transaction } as unknown as ReturnType<typeof cmsDb>);
  return { execute, transaction };
}

it('일정이 없는 경우와 백엔드 장애를 구분해 응답한다', async () => {
  const limit = vi
    .fn<() => Promise<unknown[]>>()
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('backend unavailable'));
  vi.mocked(cmsDb).mockReturnValue({
    select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
  } as unknown as ReturnType<typeof cmsDb>);
  const request = new Request('https://web.example.com/events/current');
  const missing = await currentEvent(request);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ code: 'EV001' });
  expect((await currentEvent(request)).status).toBe(503);
});

it('조회 기간이 아닐 때 개인정보를 되돌려주지 않고 Spring 형식 오류를 반환한다', async () => {
  mockCheckTx({ open: false });
  const response = await checkApplicant(post(validIdentity), '7');
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({
    code: 'AP002',
    status: 422,
    message: '합격자 조회 가능 기간이 아닙니다',
    errors: [],
  });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('access-control-allow-origin')).toBe(origin);
});

it.each(['NONE', 'PASSED', 'FAILED', 'WAITLISTED'])('%s 상태에 대해 공개 계약 필드만 반환한다', async (status) => {
  mockCheckTx({
    open: true,
    match: { nameCiphertext: encryptIdentity('name', validIdentity.name), status },
  });
  const response = await checkApplicant(post(validIdentity), '7');
  expect(await response.json()).toEqual({ eventName: '가상 발표', name: validIdentity.name, status });
});

it('잘못된 입력은 DB 조회 전에 거부하고 허용된 CORS 오리진만 통과시킨다', async () => {
  expect((await checkApplicant(post({ ...validIdentity, email: 'bad-email' }), '7')).status).toBe(422);
  expect(cmsDb).not.toHaveBeenCalled();
  expect(options(post(validIdentity)).status).toBe(204);
  expect(
    options(new Request('https://web.example.com', { headers: { Origin: 'https://unknown.example.com' } })).status,
  ).toBe(403);
});
