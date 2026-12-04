'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import type { SubmissionView, SubmissionWorkspace } from '@/lib/cms/submission-contract';

import SubmissionApprovals from './submission-approvals';
import { OrganizerSubmissionLinks } from './submission-links';
import { TeamSubmissionLinks } from './submission-team-links';
import { approvalOverview, type IssuedLink, type SubmissionTarget } from './submission-workspace';

import adminStyles from './styles.module.scss';
import styles from './submissions.module.scss';

const views = [
  { id: 'approvals', label: '승인 대기' },
  { id: 'teams', label: '조별 링크 관리' },
  { id: 'organizers', label: '운영진 링크 관리' },
] as const;
export default function SubmissionsPanel({
  workspace,
  target,
}: {
  workspace: SubmissionWorkspace;
  target?: SubmissionTarget;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { view } = workspace;
  const [issued, setIssued] = useState<IssuedLink[]>([]);
  const overview = view === 'approvals' ? approvalOverview(workspace) : null;
  const waitingCount = view === 'approvals' ? (overview?.waitingCount ?? 0) : workspace.waitingCount;
  const cohort = view === 'organizers' ? undefined : workspace.cohorts.find(({ id }) => id === workspace.cohortId);

  function selectView(next: SubmissionView) {
    if (next === view) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set('view', next);
    router.push(`/admin?${params}`);
  }

  function recordIssue(link: IssuedLink) {
    setIssued((previous) => [link, ...previous]);
  }

  return (
    <section className={styles.panel}>
      <header className={styles.heading}>
        <div>
          <h1>제출 관리</h1>
          <p>작성 링크를 발급하고 제출된 콘텐츠를 검토합니다.</p>
        </div>
      </header>
      <nav className={adminStyles.tabs} aria-label="제출 관리 메뉴">
        {views.map(({ id, label }) => (
          <button type="button" key={id} aria-pressed={id === view} onClick={() => selectView(id)}>
            {label}
            {id === 'approvals' && waitingCount > 0 && (
              <span className={adminStyles.pill} data-tone="warning">
                {waitingCount}건
              </span>
            )}
          </button>
        ))}
      </nav>
      {view !== 'organizers' && workspace.cohorts.length > 0 && (
        <div className={styles.scope}>
          <label className={adminStyles.inlineLabel}>
            기수
            <select
              value={cohort?.ordinal ?? ''}
              onChange={(event) => {
                const params = new URLSearchParams(searchParams.toString());
                params.set('view', view);
                params.set('cohort', event.target.value);
                router.push(`/admin?${params}`);
              }}
            >
              {!cohort && <option value="">기수 없음</option>}
              {workspace.cohorts.map(({ id, ordinal }) => (
                <option key={id} value={ordinal}>
                  {ordinal}기
                </option>
              ))}
            </select>
          </label>
          {view === 'approvals' && <p>운영진 제출은 기수와 관계없이 표시됩니다.</p>}
        </div>
      )}
      {view === 'approvals' && overview && (
        <SubmissionApprovals
          workspace={workspace}
          overview={overview}
          onOpenTeams={() => selectView('teams')}
          onOpenOrganizers={() => selectView('organizers')}
        />
      )}
      {view === 'teams' && (
        <TeamSubmissionLinks
          workspace={workspace}
          target={target?.kind === 'organizer' ? undefined : target}
          issued={issued.filter(({ kind }) => kind !== 'organizer')}
          onIssue={recordIssue}
        />
      )}
      {view === 'organizers' && (
        <OrganizerSubmissionLinks
          links={workspace.links}
          target={target?.kind === 'organizer' ? target : undefined}
          issued={issued.filter(({ kind }) => kind === 'organizer')}
          onIssue={recordIssue}
        />
      )}
    </section>
  );
}
