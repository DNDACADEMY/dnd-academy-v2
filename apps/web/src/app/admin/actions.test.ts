import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { reserveAdminLogin } from '@/lib/cms/admin-login-limit';
import { readAdminPermissions } from '@/lib/cms/db-helpers';
import { auth } from '@/lib/cms/supabase';

import { signIn } from './actions';

const { signInWithPassword, signOut } = vi.hoisted(() => ({
  signInWithPassword:
    vi.fn<() => Promise<{ data: { user: { id: string } | null }; error: { status: number } | null }>>(),
  signOut: vi.fn<() => Promise<void>>(),
}));

vi.mock('next/navigation', () => ({ redirect: vi.fn<typeof redirect>() }));
vi.mock('next/headers', () => ({ headers: vi.fn<typeof headers>() }));
vi.mock('@/lib/cms/admin-login-limit', () => ({ reserveAdminLogin: vi.fn<typeof reserveAdminLogin>() }));
vi.mock('@/lib/cms/db-helpers', () => ({ readAdminPermissions: vi.fn<typeof readAdminPermissions>() }));
vi.mock('@/lib/cms/supabase', () => ({
  auth: vi.fn<() => Promise<{ auth: { signInWithPassword: typeof signInWithPassword; signOut: typeof signOut } }>>(
    async () => ({ auth: { signInWithPassword, signOut } }),
  ),
}));

function form() {
  const value = new FormData();
  value.set('email', ' Admin@example.com ');
  value.set('password', 'synthetic-password');
  return value;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(headers).mockResolvedValue(new Headers());
  vi.mocked(reserveAdminLogin).mockResolvedValue(true);
  signInWithPassword.mockResolvedValue({ data: { user: { id: 'fixture-user' } }, error: null });
});

it('예약 성공 후에만 인증을 수행하고 권한이 있는 관리자에게 세션을 부여한다', async () => {
  vi.mocked(readAdminPermissions).mockResolvedValue(['content']);
  await signIn(form());
  expect(reserveAdminLogin).toHaveBeenCalledBefore(signInWithPassword);
  expect(signInWithPassword).toHaveBeenCalledWith({ email: 'Admin@example.com', password: 'synthetic-password' });
  expect(readAdminPermissions).toHaveBeenCalledWith('fixture-user');
  expect(redirect).toHaveBeenCalledWith('/admin');
});

it('공유 할당량이 소진되면 Auth를 호출하지 않는다', async () => {
  vi.mocked(reserveAdminLogin).mockResolvedValue(false);
  await signIn(form());
  expect(auth).not.toHaveBeenCalled();
  expect(redirect).toHaveBeenCalledWith('/admin?login=limited');
});

it('카운터를 사용할 수 없으면 보수적으로 차단한다', async () => {
  vi.mocked(reserveAdminLogin).mockRejectedValue(new Error('database offline'));
  await signIn(form());
  expect(auth).not.toHaveBeenCalled();
  expect(redirect).toHaveBeenCalledWith('/admin?login=unavailable');
});

it('상위 스로틀링과 잘못된 자격 증명을 구분한다', async () => {
  signInWithPassword.mockResolvedValue({ data: { user: null }, error: { status: 429 } });
  await signIn(form());
  expect(readAdminPermissions).not.toHaveBeenCalled();
  expect(redirect).toHaveBeenCalledWith('/admin?login=limited');
});

it('관리자 권한이 없는 계정의 세션을 제거한다', async () => {
  vi.mocked(readAdminPermissions).mockResolvedValue([]);
  await signIn(form());
  expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(redirect).toHaveBeenCalledWith('/admin?login=failed');
});

it('로그인 후 원래 요청했던 관리자 북마크 경로로 복귀한다', async () => {
  vi.mocked(readAdminPermissions).mockResolvedValue(['admissions']);
  const credentials = form();
  const bookmark = '/admin?section=cohorts&cohort=42&event=901#announcements';
  credentials.set('returnTo', bookmark);
  await signIn(credentials);
  expect(redirect).toHaveBeenCalledWith(bookmark);
});
