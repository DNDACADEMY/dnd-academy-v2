import { afterEach, expect, it, vi } from 'vitest';

import { collectApplicationCounts, countDeveloperRows } from './application-counts';

const request = vi.hoisted(() => vi.fn<(options: { url: string }) => Promise<{ data: object }>>());
vi.mock('google-auth-library', () => ({
  JWT: class {
    request = request;
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  request.mockReset();
});

it('counts exact positions without inferring roles from free text or shifting after a blank row', () => {
  expect(
    countDeveloperRows(
      [[46000], [], [46001], [46002], [46003], [46004]],
      [['백엔드'], ['iOS 앱'], ['Android 앱'], ['iOS 앱'], ['React Native 경험'], ['등록되지 않은 값']],
      { 백엔드: 'backend', 'Android 앱': 'android', 'iOS 앱': 'ios', 프론트엔드: 'frontend' },
    ),
  ).toEqual({ positions: { backend: 1, android: 1, ios: 1, frontend: 0 }, unclassified: 2 });
});

it('reads only the timestamp and mapped position columns when collecting observations', async () => {
  vi.useFakeTimers();
  vi.stubEnv('GOOGLE_CLIENT_EMAIL', 'fixture@example.com');
  vi.stubEnv('GOOGLE_PRIVATE_KEY', 'test');
  const spreadsheetId = 'fixture_' + 'b'.repeat(32);
  vi.stubEnv(
    'DND_APPLICATION_COUNT_SOURCES',
    JSON.stringify({
      16: {
        developer: {
          spreadsheetId,
          tab: '응답',
          positionHeader: '지원 직군',
          positionValues: { 백엔드: 'backend', 'iOS 앱': 'ios' },
        },
      },
    }),
  );
  const header = { data: { values: [['타임스탬프', '이메일 주소', '지원 직군']] } };
  const rows = (count: number) => ({
    data: {
      valueRanges: [
        { values: Array.from({ length: count }, () => [46000]) },
        { values: Array.from({ length: count }, () => ['iOS 앱']) },
      ],
    },
  });
  request
    .mockResolvedValueOnce(header)
    .mockResolvedValueOnce(rows(1))
    .mockResolvedValueOnce(header)
    .mockResolvedValueOnce(rows(2));

  const initial = await collectApplicationCounts(16);
  expect(initial?.developer?.positions.ios).toBe(1);
  expect(initial?.designer).toBeNull();
  const valuesUrl = new URL(request.mock.calls[1][0].url);
  expect(valuesUrl.searchParams.getAll('ranges')).toEqual(["'응답'!A2:A", "'응답'!C2:C"]);
  expect(request).toHaveBeenCalledTimes(2);
  expect((await collectApplicationCounts(16))?.developer?.positions.ios).toBe(2);
});

it('reports permission failures separately from unconfigured sources or zero applications', async () => {
  vi.stubEnv('GOOGLE_CLIENT_EMAIL', 'fixture@example.com');
  vi.stubEnv('GOOGLE_PRIVATE_KEY', 'test');
  vi.stubEnv(
    'DND_APPLICATION_COUNT_SOURCES',
    JSON.stringify({
      16: {
        designer: {
          spreadsheetId: 'fixture_' + 'c'.repeat(32),
          tab: '응답',
        },
      },
    }),
  );
  request.mockRejectedValue(new Error('Permission denied'));
  await expect(collectApplicationCounts(16)).rejects.toThrow('No sheet could be counted');
  await expect(collectApplicationCounts(17)).resolves.toBeNull();
});
