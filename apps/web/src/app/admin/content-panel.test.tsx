import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { ContentSummary } from '@/lib/cms/content-contract';

import { adminRequest } from './admin-request';
import ContentPanel from './content-panel';

const router = vi.hoisted(() => ({ replace: vi.fn<(href: string) => void>(), refresh: vi.fn<() => void>() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('./admin-request');

const rows: ContentSummary[] = [
  { id: 0, name: '현 멤버', state: 'published', isArchived: false },
  { id: 1, name: '전 멤버', state: 'published', isArchived: true },
  { id: 2, name: '작성 중 멤버', state: 'draft', isArchived: true },
];

it('combines organizer activity, publication status and search', () => {
  render(<ContentPanel kind="organizer" rows={rows} create={false} submissionLinks={false} />);
  const list = within(screen.getByRole('region', { name: '운영진 목록' }));
  const activity = list.getByRole('combobox', { name: '활동 상태 필터' });
  const publication = within(list.getByRole('group', { name: '게시 상태 필터' }));

  fireEvent.change(activity, { target: { value: 'former' } });
  expect(list.queryByText('현 멤버')).not.toBeInTheDocument();
  expect(list.getByText('전 멤버')).toBeVisible();
  expect(list.getByText('작성 중 멤버')).toBeVisible();

  fireEvent.click(publication.getByRole('button', { name: '공개 중' }));
  expect(list.getByText('전 멤버')).toBeVisible();
  expect(list.queryByText('작성 중 멤버')).not.toBeInTheDocument();

  fireEvent.change(list.getByRole('searchbox'), { target: { value: '현 멤버' } });
  expect(list.getByText('검색 조건에 맞는 항목이 없습니다.')).toBeVisible();

  fireEvent.change(activity, { target: { value: 'active' } });
  expect(list.getByText('현 멤버')).toBeVisible();
});

it('shows the activity filter only in the organizer library', () => {
  render(<ContentPanel kind="project" rows={[]} create={false} submissionLinks={false} />);
  expect(screen.queryByRole('combobox', { name: '활동 상태 필터' })).not.toBeInTheDocument();
});

it('lists active organizers first and preserves the existing order within each group', () => {
  render(<ContentPanel kind="organizer" rows={[rows[1], rows[0], rows[2]]} create={false} submissionLinks={false} />);
  const list = within(screen.getByRole('region', { name: '운영진 목록' }));
  expect(list.getAllByRole('rowheader').map((row) => within(row).getByRole('link').textContent)).toEqual([
    '현 멤버',
    '전 멤버',
    '작성 중 멤버',
  ]);
});

it.each(['project', 'review'] as const)('sorts %s rows before paginating and puts missing cohorts last', (kind) => {
  const entries: ContentSummary[] = [
    ...Array.from({ length: 25 }, (_, id): ContentSummary => ({
      id,
      name: `15기 항목 ${id}`,
      cohort: 15,
      state: 'published',
    })),
    { id: 212, name: '기수 미상', cohort: null, state: 'published' },
    { id: 209, name: '16기 209', cohort: 16, state: 'draft' },
    { id: 210, name: '16기 210', cohort: 16, state: 'published' },
  ];
  render(<ContentPanel kind={kind} rows={entries} create={false} submissionLinks={false} />);
  expect(
    screen
      .getAllByRole('rowheader')
      .slice(0, 2)
      .map((row) => within(row).getByRole('link').textContent),
  ).toEqual(['16기 210', '16기 209']);
  expect(screen.queryByRole('link', { name: '기수 미상' })).not.toBeInTheDocument();
  Object.defineProperty(screen.getByRole('heading', { level: 1 }), 'scrollIntoView', {
    value: vi.fn<HTMLElement['scrollIntoView']>(),
  });
  fireEvent.click(screen.getByRole('button', { name: '다음' }));
  expect(screen.getAllByRole('rowheader').at(-1)).toHaveTextContent('기수 미상');
});

it('confirms an organizer deletion and submits the current revision', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.mocked(adminRequest).mockResolvedValue({ id: 0 });
  try {
    render(
      <ContentPanel
        kind="organizer"
        rows={rows}
        create={false}
        submissionLinks={false}
        initial={{
          id: 0,
          name: '현 멤버',
          description: '',
          links: [],
          position: '개발',
          state: 'draft',
          revisionId: 21,
          editNumber: 2,
          liveRevisionId: 20,
          liveEditNumber: 1,
        }}
      />,
    );
    const button = screen.getByRole('button', { name: '프로필 삭제' });
    fireEvent.click(button);
    expect(adminRequest).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/admin?section=content&kind=organizer'));
    expect(adminRequest).toHaveBeenCalledWith('content', {
      action: 'delete',
      kind: 'organizer',
      id: 0,
      revisionId: 21,
      editNumber: 2,
    });
  } finally {
    confirm.mockRestore();
  }
});

it('keeps a filtered page visible after opening and leaving the editor', () => {
  const projects = Array.from({ length: 32 }, (_, id): ContentSummary => ({
    id,
    name: `검증 프로젝트 ${id}`,
    state: id === 26 ? 'draft' : 'published',
    liveRevisionId: id,
    cohort: id === 31 ? 15 : 16,
  }));
  const props = { kind: 'project' as const, rows: projects, create: false, submissionLinks: false };
  const view = render(<ContentPanel {...props} />);
  const list = within(screen.getByRole('region', { name: '프로젝트 목록' }));
  fireEvent.change(list.getByRole('searchbox'), { target: { value: '검증' } });
  fireEvent.change(list.getByRole('combobox', { name: '기수 필터' }), { target: { value: '16' } });
  fireEvent.click(within(list.getByRole('group', { name: '게시 상태 필터' })).getByRole('button', { name: '공개 중' }));
  const editedRow = within(list.getByRole('row', { name: /검증 프로젝트 26/ }));
  expect(editedRow.getByText('공개 중')).toBeVisible();
  expect(editedRow.getByText('수정 초안')).toBeVisible();
  const scrollIntoView = vi.fn<HTMLElement['scrollIntoView']>();
  Object.defineProperty(screen.getByRole('heading', { name: '프로젝트 관리' }), 'scrollIntoView', {
    value: scrollIntoView,
  });
  fireEvent.click(list.getByRole('button', { name: '다음' }));
  expect(scrollIntoView).toHaveBeenCalled();
  expect(list.getByText('2 / 2 페이지')).toBeVisible();
  expect(list.getByRole('link', { name: '검증 프로젝트 4' })).toBeVisible();

  view.rerender(
    <ContentPanel
      {...props}
      initial={{
        id: 4,
        name: '검증 프로젝트 4',
        cohort: 16,
        state: 'draft',
        liveRevisionId: 26,
        revisionId: 80,
        editNumber: 2,
        description: '',
        links: [],
      }}
    />,
  );
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '← 목록으로' })).toBeVisible();

  view.rerender(<ContentPanel {...props} />);
  expect(screen.getByRole('searchbox')).toHaveValue('검증');
  expect(screen.getByRole('combobox', { name: '기수 필터' })).toHaveValue('16');
  const publication = within(screen.getByRole('group', { name: '게시 상태 필터' }));
  expect(publication.getByRole('button', { name: '공개 중' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('2 / 2 페이지')).toBeVisible();
  expect(screen.getByRole('link', { name: '검증 프로젝트 4' })).toBeVisible();
  fireEvent.click(publication.getByRole('button', { name: '초안' }));
  expect(screen.getByRole('link', { name: '검증 프로젝트 26' })).toBeVisible();
  expect(screen.queryByRole('link', { name: '검증 프로젝트 4' })).not.toBeInTheDocument();
});
