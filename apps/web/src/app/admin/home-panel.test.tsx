import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { HomeWorkspace } from '@/lib/cms/home-contract';

import { adminRequest } from './admin-request';
import HomePanel from './home-panel';

vi.mock('./admin-request');

const workspace: HomeWorkspace = {
  revisionId: 1,
  publishedId: 1,
  input: {
    stats: {
      cumulativeApplicants: 1,
      totalParticipants: 1,
      totalProjects: 1,
      dropouts: 0,
      dropoutCohort: 16,
      asOf: null,
    },
    sponsorInfo: { description: '후원 안내', contactUrl: null },
    automaticProjects: false,
    faqs: [
      { question: '첫 질문', answer: '첫 답변', visible: true },
      { question: '두 번째 질문', answer: '두 번째 답변', visible: false },
    ],
    sponsors: [],
    projectIds: [],
  },
};

it('preserves the expanded FAQ and its edits after reordering and saving', async () => {
  const faqs = [{ ...workspace.input.faqs[1], answer: '바뀐 답변' }, workspace.input.faqs[0]];
  const input = { ...workspace.input, faqs };
  vi.mocked(adminRequest).mockResolvedValueOnce({ ...workspace, revisionId: 2, input });

  render(<HomePanel initial={workspace} cohortNumber={16} />);
  expect(screen.getByText('현재 게시본')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: '답변' })).not.toBeInTheDocument();

  const second = within(screen.getByRole('group', { name: '두 번째 질문' }));
  const toggle = second.getByRole('button', { name: '두 번째 질문 비공개' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  fireEvent.change(second.getByRole('textbox', { name: '답변' }), { target: { value: '바뀐 답변' } });
  fireEvent.click(second.getByRole('button', { name: '항목 2 위로' }));

  expect(screen.getAllByRole('group', { name: /질문$/ })[0]).toBe(
    second.getByRole('button', { name: '항목 1 삭제' }).closest('[role=group]'),
  );
  expect(second.getByRole('textbox', { name: '답변' })).toHaveValue('바뀐 답변');
  expect(screen.getByText('저장하지 않은 변경 사항')).toBeVisible();
  expect(screen.getByRole('button', { name: '홈 게시' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));

  expect(await screen.findByText('공개 중 · 수정 초안')).toBeVisible();
  expect(adminRequest).toHaveBeenCalledWith('home', { action: 'save', revisionId: 1, input });
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(second.getByRole('textbox', { name: '답변' })).toHaveValue('바뀐 답변');
  expect(screen.getByRole('button', { name: '홈 게시' })).toBeEnabled();
});

it('변경 후 저장 후 게시 버튼으로 저장과 게시를 한 번에 처리하고 필드별 검증 오류를 표시한다', async () => {
  vi.stubGlobal('confirm', vi.fn<typeof window.confirm>().mockReturnValue(true));
  const updatedFaqs = [{ ...workspace.input.faqs[0], answer: '새 답변' }, workspace.input.faqs[1]];
  const updatedInput = { ...workspace.input, faqs: updatedFaqs };
  vi.mocked(adminRequest)
    .mockResolvedValueOnce({ ...workspace, revisionId: 2, input: updatedInput })
    .mockResolvedValueOnce({ ...workspace, revisionId: 2, publishedId: 2, input: updatedInput });

  render(<HomePanel initial={workspace} cohortNumber={16} />);
  const first = within(screen.getByRole('group', { name: '첫 질문' }));
  fireEvent.click(first.getByRole('button', { name: '첫 질문 공개' }));
  fireEvent.change(first.getByRole('textbox', { name: '답변' }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));
  expect(await screen.findByText('FAQ 1번 항목의 답변을(를) 확인해 주세요.')).toBeVisible();

  fireEvent.change(first.getByRole('textbox', { name: '답변' }), { target: { value: '새 답변' } });
  fireEvent.click(screen.getByRole('button', { name: '저장 후 게시' }));
  expect(await screen.findByText('홈에 게시했습니다.')).toBeVisible();
  expect(adminRequest).toHaveBeenCalledWith('home', { action: 'save', revisionId: 1, input: updatedInput });
  expect(adminRequest).toHaveBeenCalledWith('home', { action: 'publish', revisionId: 2 });
  vi.unstubAllGlobals();
});
