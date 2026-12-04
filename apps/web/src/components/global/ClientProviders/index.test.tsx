import * as ChannelService from '@channel.io/channel-web-sdk-loader';
import { render, screen } from '@testing-library/react';
import { usePathname } from 'next/navigation';

import ClientProviders from '.';

vi.mock('next/navigation', () => ({ usePathname: vi.fn<typeof usePathname>() }));
vi.mock('@channel.io/channel-web-sdk-loader', () => ({
  loadScript: vi.fn<() => void>(),
  boot: vi.fn<() => void>(),
  shutdown: vi.fn<() => void>(),
}));
vi.mock('@/components/organisms/SnowfallSection', () => ({ default: () => <div>눈 효과</div> }));
vi.mock('@/utils', () => ({ isChristmasTheme: () => process.env.NEXT_PUBLIC_THEME === 'CHRISTMAS' }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(usePathname).mockReturnValue('/');
  vi.stubEnv('NEXT_PUBLIC_THEME', '');
});

afterEach(() => vi.unstubAllEnvs());

it('leaves page content in the native document flow', () => {
  const { container } = render(
    <ClientProviders>
      <main>콘텐츠</main>
    </ClientProviders>,
  );
  expect(container.firstElementChild).toBe(screen.getByRole('main'));
});

it.each(['/admin', '/admin/home-preview'])('skips the public integrations on a direct visit to %s', (path) => {
  vi.stubEnv('NEXT_PUBLIC_THEME', 'CHRISTMAS');
  vi.mocked(usePathname).mockReturnValue(path);
  render(<ClientProviders>관리자</ClientProviders>);

  expect(screen.getByText('관리자')).toBeVisible();
  expect(screen.queryByText('눈 효과')).not.toBeInTheDocument();
  expect(ChannelService.loadScript).not.toHaveBeenCalled();
  expect(ChannelService.boot).not.toHaveBeenCalled();
  expect(ChannelService.shutdown).not.toHaveBeenCalled();
});

it('shuts down on admin navigation and boots again on returning to a public page', () => {
  vi.stubEnv('NEXT_PUBLIC_THEME', 'CHRISTMAS');
  const view = render(<ClientProviders>콘텐츠</ClientProviders>);
  expect(ChannelService.boot).toHaveBeenCalledTimes(1);
  expect(screen.getByText('눈 효과')).toBeVisible();

  vi.mocked(usePathname).mockReturnValue('/admin');
  view.rerender(<ClientProviders>관리자</ClientProviders>);
  expect(ChannelService.shutdown).toHaveBeenCalledTimes(1);
  expect(ChannelService.boot).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('눈 효과')).not.toBeInTheDocument();

  vi.mocked(usePathname).mockReturnValue('/admin/home-preview');
  view.rerender(<ClientProviders>홈 미리보기</ClientProviders>);
  expect(ChannelService.shutdown).toHaveBeenCalledTimes(1);

  vi.mocked(usePathname).mockReturnValue('/');
  view.rerender(<ClientProviders>콘텐츠</ClientProviders>);
  expect(ChannelService.boot).toHaveBeenCalledTimes(2);
  expect(screen.getByText('눈 효과')).toBeVisible();
});
