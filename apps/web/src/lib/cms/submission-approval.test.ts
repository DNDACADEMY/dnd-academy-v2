import { contentAssets } from './content';
import type { ContentRecord } from './content-contract';
import type { mediaAssets, previewMedia } from './media-assets';
import { approveSubmissions, inspectSubmission, reviewApproval } from './submission-approval';
import { type Submission, organizerProfileFrom } from './submission-contract';
import { processSubmissionPublication } from './submission-publication';
import {
  advanceSubmissionPublication,
  claimSubmissionPublication,
  queueReviewedSubmissionPublication,
  readAdminSubmissionReview,
  releaseSubmissionPublication,
} from './submission-publication-repository';

vi.mock('./content', () => ({ contentAssets: vi.fn<typeof contentAssets>(() => []) }));
vi.mock('./media-assets', () => ({
  mediaAssets: vi.fn<typeof mediaAssets>(async () => new Map()),
  previewMedia: vi.fn<typeof previewMedia>(async () => []),
}));
vi.mock('./submission-publication-repository', () => ({
  advanceSubmissionPublication: vi.fn<typeof advanceSubmissionPublication>(),
  claimSubmissionPublication: vi.fn<typeof claimSubmissionPublication>(),
  queueReviewedSubmissionPublication: vi.fn<typeof queueReviewedSubmissionPublication>(),
  readAdminSubmissionReview: vi.fn<typeof readAdminSubmissionReview>(),
  releaseSubmissionPublication: vi.fn<typeof releaseSubmissionPublication>(),
}));

const actor = 'admin';
const base: ContentRecord = {
  id: 0,
  revisionId: 1,
  editNumber: 1,
  position: '개발',
  author: '',
  name: '운영진',
  description: '발급 당시 소개',
  links: [{ kind: 'email', url: 'mailto:private@example.com' }],
  mbti: 'ISTP',
  details: [
    { kind: 'now', body: '기존 이력' },
    { kind: 'role', body: '기존 업무' },
    { kind: 'recommendation', body: '기존 추천 이유' },
    { kind: 'share', body: 'https://example.com/profile' },
  ],
  skills: [],
  isArchived: false,
};

function review(
  input: Partial<Submission['input']>,
  current: ContentRecord = base,
  editor: ContentRecord | null = null,
) {
  const submission: Submission = {
    id: 'organizer-link',
    kind: 'organizer',
    label: '운영진 소개',
    teamId: null,
    memberId: null,
    targetId: base.id,
    expiresAt: '2026-12-20T00:00:00+09:00',
    state: 'submitted',
    version: 2,
    savedAt: null,
    cohort: null,
    teamNumber: null,
    publishedId: null,
    projectName: null,
    input: {
      name: base.name,
      description: base.description,
      links: [],
      position: base.position ?? null,
      cohort: null,
      projectId: null,
      organizerProfile: organizerProfileFrom(base),
      ...input,
    },
  };

  return { submission, base, current, editor, archived: false };
}

beforeEach(() => vi.clearAllMocks());

it('실제 게시 변경사항만 표시하고 라이브 프로필의 무관한 수정은 유지한다', async () => {
  const current = {
    ...base,
    revisionId: 2,
    description: '링크 발급 후 관리자가 게시한 소개',
  };
  const row = review({ name: '수정한 이름' }, current);
  vi.mocked(readAdminSubmissionReview).mockResolvedValueOnce([row]);

  const result = await inspectSubmission(actor, row.submission.id);

  expect(result.changes).toEqual([{ field: 'name', before: base.name, after: '수정한 이름' }]);
  expect(result.draft).toMatchObject({ name: '수정한 이름', description: current.description, links: [] });
});

it('동시 수정이 제출 내용과 충돌하지 않아도 오래된 검토본의 승인은 거부한다', async () => {
  const row = review({ name: '새 이름' });
  const updated = { ...row, current: { ...base, revisionId: 2, description: '별도로 바뀐 소개' } };
  vi.mocked(readAdminSubmissionReview).mockResolvedValueOnce([row]).mockResolvedValueOnce([updated]);

  const original = await reviewApproval(actor, [row.submission.id]);
  expect(original.conflicts).toEqual([]);
  await expect(approveSubmissions(actor, [row.submission.id], original.fingerprint)).rejects.toMatchObject({
    code: '40001',
  });
  expect(readAdminSubmissionReview).toHaveBeenCalledTimes(2);
  expect(queueReviewedSubmissionPublication).not.toHaveBeenCalled();
});

it('충돌이 있으면 확인 동의를 요구하고 이전 검토본에 대한 동의는 거부한다', async () => {
  const current = { ...base, revisionId: 2, description: '관리자가 게시한 소개' };
  const row = review({ description: '링크에서 제출한 소개' }, current);
  const updated = { ...row, current: { ...current, revisionId: 3, description: '다시 변경한 소개' } };
  vi.mocked(readAdminSubmissionReview)
    .mockResolvedValueOnce([row])
    .mockResolvedValueOnce([row])
    .mockResolvedValueOnce([updated]);

  const first = await reviewApproval(actor, [row.submission.id]);
  expect(first.conflicts).toEqual([{ id: row.submission.id, field: 'description' }]);
  await expect(approveSubmissions(actor, [row.submission.id], first.fingerprint)).rejects.toMatchObject({
    code: '40001',
  });
  await expect(approveSubmissions(actor, [row.submission.id], first.fingerprint, true)).rejects.toMatchObject({
    code: '40001',
  });

  vi.mocked(readAdminSubmissionReview).mockResolvedValueOnce([updated]).mockResolvedValueOnce([updated]);
  vi.mocked(queueReviewedSubmissionPublication).mockResolvedValueOnce('job-id');
  const currentReview = await reviewApproval(actor, [row.submission.id]);
  await expect(approveSubmissions(actor, [row.submission.id], currentReview.fingerprint, true)).resolves.toEqual({
    jobId: 'job-id',
  });
  expect(queueReviewedSubmissionPublication).toHaveBeenLastCalledWith({
    actor,
    selectedTeam: null,
    linkIds: [row.submission.id],
    fingerprint: currentReview.fingerprint,
    expectedVersions: { [row.submission.id]: [3, null, null] },
  });
});

it('미리보기 값을 게시에 전달하고 독립·충돌 초안 편집본을 복원한다', async () => {
  const editor: ContentRecord = {
    ...base,
    revisionId: 2,
    editNumber: 3,
    state: 'draft',
    description: '관리자 초안의 소개',
    details: base.details?.map((entry) => (entry.kind === 'role' ? { ...entry, body: '관리자 초안의 업무' } : entry)),
  };
  const row = review(
    { organizerProfile: { ...organizerProfileFrom(base), now: [], role: '제출한 업무' } },
    base,
    editor,
  );
  vi.mocked(readAdminSubmissionReview).mockResolvedValueOnce([row]).mockResolvedValueOnce([row]);
  const preview = await inspectSubmission(actor, row.submission.id);
  const { fingerprint: confirmation, conflicts } = await reviewApproval(actor, [row.submission.id]);

  expect(preview.changes).toEqual([
    { field: 'now', before: ['기존 이력'], after: [] },
    { field: 'role', before: '기존 업무', after: '제출한 업무' },
  ]);
  expect(conflicts).toEqual([{ id: row.submission.id, field: 'role' }]);

  const published = [{ id: base.id, kind: 'organizer' as const }];
  vi.mocked(claimSubmissionPublication).mockResolvedValueOnce({
    id: 'job-id',
    state: 'processing',
    actor,
    fingerprint: confirmation,
    linkIds: [row.submission.id],
    assets: {},
  });
  vi.mocked(readAdminSubmissionReview).mockResolvedValueOnce([row]);
  vi.mocked(advanceSubmissionPublication).mockResolvedValueOnce(published);

  await expect(processSubmissionPublication('job-id')).resolves.toEqual({ state: 'published', published });
  expect(advanceSubmissionPublication).toHaveBeenLastCalledWith('job-id', expect.any(String), {
    items: [
      {
        kind: 'organizer',
        linkId: row.submission.id,
        expectedLive: base.revisionId,
        expectedRevision: editor.revisionId,
        expectedEdit: editor.editNumber,
        input: { ...preview.draft, links: base.links },
        restoreDraft: {
          ...preview.draft,
          links: base.links,
          description: editor.description,
          details: [
            { kind: 'role', body: '관리자 초안의 업무' },
            { kind: 'recommendation', body: '기존 추천 이유' },
            { kind: 'share', body: 'https://example.com/profile' },
          ],
        },
      },
    ],
  });
});
