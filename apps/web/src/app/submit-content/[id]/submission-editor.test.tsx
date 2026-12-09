import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { Submission } from '@/lib/cms/submission-contract';

import SubmissionEditor from './submission-editor';

const sampleSubmission: Submission = {
  id: 'sub-1',
  kind: 'project',
  state: 'editing',
  version: 1,
  cohort: 16,
  teamId: 'team-1',
  teamNumber: 2,
  memberId: null,
  publishedId: null,
  label: '디엔디 메이커스',
  expiresAt: '2026-12-25T14:59:00.000Z',
  savedAt: '2026-12-09T06:00:00.000Z',
  targetId: 101,
  projectName: null,
  input: {
    name: '디엔디 메이커스',
    title: '협업을 돕는 사이드 프로젝트 도구',
    description: '프로젝트 소개 본문입니다.',
    cohort: 16,
    position: null,
    projectId: 101,
    skills: ['React'],
    links: [{ kind: 'github', url: 'https://github.com/DNDACADEMY/dnd-academy-v2' }],
    thumbnailId: 'thumb-1',
    pdfId: 'pdf-1',
    images: [{ mediaId: 'img-1' }, { mediaId: 'img-2' }],
  },
};

describe('SubmissionEditor UX', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('guards unsaved edits with beforeunload, previews attached media thumbnails with gallery reordering, and shows rich completion details', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        action: string;
        input?: Submission['input'];
      };

      if (body.action === 'read' || body.action === 'open') {
        return new Response(JSON.stringify(sampleSubmission), { status: 200 });
      }
      if (body.action === 'save') {
        return new Response(
          JSON.stringify({
            ...sampleSubmission,
            version: 2,
            savedAt: '2026-12-09T07:00:00.000Z',
            input: { ...sampleSubmission.input, ...body.input },
          }),
          { status: 200 },
        );
      }
      if (body.action === 'submit') {
        return new Response(
          JSON.stringify({
            ...sampleSubmission,
            state: 'submitted',
            version: 3,
            input: { ...sampleSubmission.input, ...body.input },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ skills: ['React', 'TypeScript'] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<SubmissionEditor id="sub-1" />);

    await screen.findByDisplayValue('디엔디 메이커스');

    // Clean state should not block beforeunload
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);

    // Attached media thumbnails should be rendered inside the form (not blind remove-only buttons)
    expect(screen.getByAltText('첨부된 대표 이미지')).toHaveAttribute(
      'src',
      '/api/submissions/sub-1/media?asset=thumb-1',
    );
    expect(screen.getByAltText('첨부된 갤러리 이미지 1')).toHaveAttribute(
      'src',
      '/api/submissions/sub-1/media?asset=img-1',
    );
    expect(screen.getByAltText('첨부된 갤러리 이미지 2')).toHaveAttribute(
      'src',
      '/api/submissions/sub-1/media?asset=img-2',
    );

    // Reorder gallery image 2 up -> becomes dirty and swaps order
    fireEvent.click(screen.getByRole('button', { name: '갤러리 이미지 2 위로 이동' }));
    expect(screen.getByText('저장하지 않은 변경 사항')).toBeInTheDocument();
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    expect(screen.getByAltText('첨부된 갤러리 이미지 1')).toHaveAttribute(
      'src',
      '/api/submissions/sub-1/media?asset=img-2',
    );

    // Temporary save clears dirty beforeunload guard
    fireEvent.click(screen.getByRole('button', { name: '임시 저장' }));
    await screen.findByText('임시 저장했습니다.');
    await waitFor(() => {
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    });

    // Final submit shows enriched completion screen with target context and link home
    fireEvent.click(screen.getByRole('button', { name: '제출' }));
    fireEvent.click(screen.getByRole('button', { name: '제출 확정' }));

    await screen.findByRole('heading', { name: '제출이 완료되었습니다' });
    expect(screen.getByText(/16기 2조 · 디엔디 메이커스/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /DND 홈페이지로 이동/ })).toHaveAttribute('href', '/');
  });

  it('clears dirty state when organizer career textarea is typed into and cleared back to empty', async () => {
    const organizerSubmission: Submission = {
      ...sampleSubmission,
      kind: 'organizer',
      cohort: null,
      teamId: null,
      teamNumber: null,
      input: {
        name: '김운영',
        description: '한 줄 소개',
        cohort: null,
        position: '개발',
        projectId: null,
        skills: [],
        links: [],
        thumbnailId: null,
        organizerProfile: {
          mbti: 'INTJ',
          now: [],
          previous: [],
          role: '',
          recommendation: '',
          interests: '',
        },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(organizerSubmission), { status: 200 })),
    );

    render(<SubmissionEditor id="sub-org" />);
    const nowInput = await screen.findByLabelText('현재 이력');

    fireEvent.change(nowInput, { target: { value: 'DND 운영진' } });
    expect(screen.getByText('저장하지 않은 변경 사항')).toBeInTheDocument();

    fireEvent.change(nowInput, { target: { value: '' } });
    expect(screen.queryByText('저장하지 않은 변경 사항')).not.toBeInTheDocument();
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });
});
