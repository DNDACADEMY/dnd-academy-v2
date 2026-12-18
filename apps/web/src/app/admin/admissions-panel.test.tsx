import { fireEvent, render, screen, within } from '@testing-library/react';
import { useRouter } from 'next/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AdmissionsState } from '@/lib/cms/admissions-contract';

import AdmissionsPanel from './admissions-panel';
import { CohortAnnouncements } from './cohort-announcements';
import { parseResultCsv } from './parse-result-csv';

vi.mock('next/navigation', () => ({
  useRouter: vi.fn<typeof useRouter>(() => ({
    refresh: vi.fn<() => void>(),
    back: vi.fn<() => void>(),
    forward: vi.fn<() => void>(),
    push: vi.fn<ReturnType<typeof useRouter>['push']>(),
    replace: vi.fn<ReturnType<typeof useRouter>['replace']>(),
    prefetch: vi.fn<ReturnType<typeof useRouter>['prefetch']>(),
    hmrRefresh: vi.fn<() => void>(),
    bfcacheId: 'fixture',
  })),
}));

const initial: AdmissionsState = {
  cohorts: [{ id: 16, ordinal: 16 }],
  events: [
    {
      id: 42,
      cohort_id: 16,
      name: '가상 발표',
      starts_at: '2026-12-19T00:00:00+09:00',
      ends_at: null,
      ready: false,
      is_current: true,
    },
  ],
  match: null,
};

function mockRequests() {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  return request;
}

function fillIdentity(container: HTMLElement = document.body) {
  fireEvent.change(within(container).getByLabelText('이름'), { target: { value: '가상 지원자' } });
  fireEvent.change(within(container).getByLabelText('지원 이메일'), { target: { value: 'applicant@example.test' } });
}

describe('admissions save and refresh', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('retries only the selected result read after a confirmed save and keeps the applicant visible', async () => {
    const match = { id: 100, position: 'FRONTEND', status: 'NONE' };
    const request = mockRequests()
      .mockResolvedValueOnce(Response.json({ ...initial, match }))
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', changed: 1 }))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ...match, status: 'PASSED' }));
    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="results" />);

    fillIdentity();
    fireEvent.click(screen.getByRole('button', { name: '개별 결과 조회' }));
    await screen.findByRole('button', { name: '개별 결과 저장' });
    fireEvent.change(screen.getByLabelText('새 결과'), { target: { value: 'PASSED' } });
    fireEvent.click(screen.getByRole('button', { name: '개별 결과 저장' }));
    expect(await screen.findByText(/저장 완료 · 목록 갱신 실패/)).toBeInTheDocument();
    expect(screen.getByLabelText('이름')).toHaveValue('가상 지원자');
    expect(screen.getByRole('button', { name: '개별 결과 저장' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '다시 조회' }));
    expect(await screen.findByText('1건을 반영했습니다.')).toBeInTheDocument();
    expect(screen.getByLabelText('새 결과')).toHaveValue('PASSED');
    expect(request.mock.calls.map(([url, options]) => [url, options?.method ?? 'GET'])).toEqual([
      ['/api/admin/admissions', 'POST'],
      ['/api/admin/admissions', 'POST'],
      ['/api/admin/admissions?scope=result&eventId=42&applicantId=100', 'GET'],
      ['/api/admin/admissions?scope=result&eventId=42&applicantId=100', 'GET'],
    ]);
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
      action: 'results',
      eventId: 42,
      rows: [{ name: '가상 지원자', email: 'applicant@example.test', status: 'PASSED' }],
    });
  });

  it('clears the result selection when switching events without clearing applicant input', async () => {
    const request = mockRequests().mockResolvedValueOnce(
      Response.json({ ...initial, match: { id: 100, position: 'FRONTEND', status: 'NONE' } }),
    );
    const events = [...initial.events, { ...initial.events[0], id: 43, is_current: false }];
    render(<AdmissionsPanel events={events} cohort={initial.cohorts[0]} initialTab="results" />);

    fillIdentity();
    fireEvent.click(screen.getByRole('button', { name: '개별 결과 조회' }));
    await screen.findByRole('button', { name: '개별 결과 저장' });

    const eventPicker = screen.getByLabelText('발표 이벤트');
    fireEvent.change(eventPicker, { target: { value: '43' } });
    fireEvent.change(eventPicker, { target: { value: '42' } });
    expect(screen.queryByRole('button', { name: '개별 결과 저장' })).toBeNull();
    expect(screen.getByLabelText('이름')).toHaveValue('가상 지원자');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps input on a rejected save and reports duplicate registration without a refresh', async () => {
    const request = mockRequests()
      .mockResolvedValueOnce(Response.json({ total: 0, counts: {}, rows: [] }))
      .mockResolvedValueOnce(Response.json({ message: '대상 기수를 확인해 주세요.' }, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ outcome: 'duplicate' }));
    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="applicants" />);
    fillIdentity();
    const card = screen.getByRole('heading', { name: '지원자 개별 등록' }).closest('section') as HTMLElement;
    const save = within(card).getByRole('button', { name: '지원자 등록' });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('대상 기수를 확인해 주세요.');
    expect(screen.getByLabelText('지원 이메일')).toHaveValue('applicant@example.test');
    expect(screen.queryByRole('button', { name: '다시 조회' })).toBeNull();

    fireEvent.click(save);
    expect(await screen.findByText('이미 등록되어 있습니다.')).toBeInTheDocument();
    expect(request.mock.calls.map(([, options]) => options?.method ?? 'GET')).toEqual(['GET', 'POST', 'POST']);
  });

  it('등록된 지원자 전체 명단을 조회하고 직군·검색어로 필터링한다', async () => {
    mockRequests().mockResolvedValueOnce(
      Response.json({
        total: 2,
        counts: { BACKEND: 1, DESIGNER: 1 },
        rows: [
          { id: 2, name: '김백엔드', email: 'be@example.test', position: 'BACKEND' },
          { id: 1, name: '이디자인', email: 'design@example.test', position: 'DESIGNER' },
        ],
      }),
    );
    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="applicants" />);

    expect(await screen.findByText('김백엔드')).toBeInTheDocument();
    expect(screen.getByText('이디자인')).toBeInTheDocument();
    expect(screen.getByText('2명')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('직군 필터'), { target: { value: 'DESIGNER' } });
    expect(screen.queryByText('김백엔드')).toBeNull();
    expect(screen.getByText('이디자인')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('직군 필터'), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByLabelText('지원자 검색'), { target: { value: 'be@example' } });
    expect(screen.getByText('김백엔드')).toBeInTheDocument();
    expect(screen.queryByText('이디자인')).toBeNull();
  });

  it('지원자 명단에서 직군 변경·합불 변경·삭제를 즉시 반영한다', async () => {
    vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));
    const request = mockRequests()
      .mockResolvedValueOnce(
        Response.json({
          total: 1,
          counts: { BACKEND: 1 },
          rows: [{ id: 2, name: '김백엔드', email: 'be@example.test', position: 'BACKEND', status: 'NONE' }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 2 }))
      .mockResolvedValueOnce(
        Response.json({
          total: 1,
          counts: { FRONTEND: 1 },
          rows: [{ id: 2, name: '김백엔드', email: 'be@example.test', position: 'FRONTEND', status: 'NONE' }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', changed: 1 }))
      .mockResolvedValueOnce(
        Response.json({
          total: 1,
          counts: { FRONTEND: 1 },
          rows: [{ id: 2, name: '김백엔드', email: 'be@example.test', position: 'FRONTEND', status: 'PASSED' }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 2 }))
      .mockResolvedValueOnce(Response.json({ total: 0, counts: {}, rows: [] }));

    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="applicants" />);
    expect(await screen.findByText('김백엔드')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('김백엔드 직군'), { target: { value: 'FRONTEND' } });
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByLabelText('김백엔드 직군')).toHaveValue('FRONTEND'));

    fireEvent.change(screen.getByLabelText('김백엔드 합불 결과'), { target: { value: 'PASSED' } });
    expect(await screen.findByText('1건을 반영했습니다.')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole('button', { name: '삭제' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(await screen.findByText('등록된 지원자가 없습니다.')).toBeInTheDocument();
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(3);
  });

  it('refreshes only the edited event and writes dates at the KST boundary', async () => {
    const request = mockRequests()
      .mockResolvedValueOnce(Response.json({ outcome: 'saved', id: 42 }))
      .mockResolvedValueOnce(Response.json({ event: { ...initial.events[0], name: '새 발표' }, currentEventId: 42 }));
    render(<CohortAnnouncements cohort={initial.cohorts[0]} initial={initial.events} />);

    fireEvent.change(screen.getByLabelText('표시명'), { target: { value: '새 발표' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 저장' }));
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /새 발표/ })).toBeInTheDocument();
    expect(request).toHaveBeenLastCalledWith('/api/admin/admissions?scope=event&eventId=42', { cache: 'no-store' });
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
      action: 'event',
      startsAt: '2026-12-19T00:00:00+09:00',
    });
  });

  it('preserves CSV parsing and reports a batch with zero changed results', async () => {
    const request = mockRequests().mockResolvedValueOnce(Response.json({ outcome: 'saved', changed: 0 }));
    vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));
    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="results" />);
    const csv = new File(['fixture'], 'results.csv', { type: 'text/csv' });
    Object.defineProperty(csv, 'text', {
      value: async () => 'name,email,status\r\n"가상, 지원자",csv@example.test,NONE',
    });
    const input = screen.getByLabelText('결과 CSV') as HTMLInputElement;
    // FormData reads the file from the form in browsers.
    const NativeFormData = FormData;
    vi.stubGlobal(
      'FormData',
      class extends NativeFormData {
        override get(name: string) {
          return name === 'csv' ? csv : super.get(name);
        }
      },
    );
    fireEvent.submit(input.form as HTMLFormElement);
    expect(await screen.findByText('변경 없음')).toBeInTheDocument();
    const download = screen.getByRole('link', { name: '샘플 CSV 다운로드' });
    const csvBody = download.getAttribute('href')?.split(',')[1] ?? '';
    expect(download).toHaveAttribute('download', 'admission-results-sample.csv');
    expect(parseResultCsv(decodeURIComponent(csvBody))).toEqual([
      { name: '테스트', email: 'test@example.com', status: 'PASSED' },
    ]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
      action: 'results',
      rows: [{ name: '가상, 지원자', email: 'csv@example.test', status: 'NONE' }],
    });
  });

  it('결과 CSV 일괄 반영 시 대상 직군을 선택하면 position과 함께 전송한다', async () => {
    const request = mockRequests().mockResolvedValueOnce(Response.json({ outcome: 'saved', changed: 1 }));
    vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));
    render(<AdmissionsPanel events={initial.events} cohort={initial.cohorts[0]} initialTab="results" />);
    fireEvent.change(screen.getByLabelText('대상 직군'), { target: { value: 'DESIGNER' } });
    const csv = new File(['fixture'], 'designer-results.csv', { type: 'text/csv' });
    Object.defineProperty(csv, 'text', {
      value: async () => '이름,이메일,결과,예비순위\r\n김디자인,design@example.test,합격,\r\n',
    });
    const input = screen.getByLabelText('결과 CSV') as HTMLInputElement;
    const NativeFormData = FormData;
    vi.stubGlobal(
      'FormData',
      class extends NativeFormData {
        override get(name: string) {
          return name === 'csv' ? csv : super.get(name);
        }
      },
    );
    fireEvent.submit(input.form as HTMLFormElement);
    expect(await screen.findByText('1건을 반영했습니다.')).toBeInTheDocument();
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      action: 'results',
      eventId: 42,
      position: 'DESIGNER',
      rows: [{ name: '김디자인', email: 'design@example.test', status: 'PASSED', waitlistRank: null }],
    });
  });
});
