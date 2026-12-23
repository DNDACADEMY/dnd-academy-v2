'use client';

import { memo, useState } from 'react';

import { reviewPositions } from '@/lib/cms/content-contract';
import type { SubmissionTeam } from '@/lib/cms/submission-contract';

import { adminRequest } from './admin-request';
import type { Expiry, IssuedLink } from './submission-workspace';

import styles from './submissions.module.scss';

export const IssuedLinkReceipts = memo(function IssuedLinkReceipts({
  links,
  onCopySuccess,
  onCopyError,
}: {
  links: IssuedLink[];
  onCopySuccess: (message: string) => void;
  onCopyError: (message: string) => void;
}) {
  const [copied, setCopied] = useState<string>();
  if (links.length === 0) return null;

  return (
    <div className={`${styles.box} ${styles.receipts}`}>
      <header className={styles.cardHeading}>
        <div>
          <h2>이번에 발급한 링크</h2>
          <p>이 작업 중 발급한 주소를 복사해 작성자에게 전달하세요. 새로고침하면 주소를 다시 볼 수 없습니다.</p>
        </div>
      </header>
      <ul>
        {links.map(({ id, label: name, url }) => (
          <li className={styles.copyRow} key={id}>
            <label>
              {name}
              <input readOnly value={url} onFocus={(event) => event.target.select()} />
            </label>
            <button
              type="button"
              aria-label={`${name} 링크 복사`}
              onClick={() =>
                void navigator.clipboard
                  .writeText(url)
                  .then(() => {
                    setCopied(id);
                    onCopySuccess('링크를 복사했습니다.');
                  })
                  .catch(() => onCopyError('주소를 선택해 직접 복사해 주세요.'))
              }
            >
              {copied === id ? '복사 완료' : '복사'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
});

export const SubmissionTeamMembersCard = memo(function SubmissionTeamMembersCard({
  team,
  busy,
  onEditTeamDeadline,
  onRun,
  onMemberAdded,
}: {
  team: SubmissionTeam;
  busy: boolean;
  onEditTeamDeadline: (scope: Expiry, title: string) => void;
  onRun: (action: () => Promise<void>) => Promise<void>;
  onMemberAdded: () => void;
}) {
  const [memberName, setMemberName] = useState('');
  const [reviewPosition, setReviewPosition] = useState<(typeof reviewPositions)[number]>(reviewPositions[0]);

  return (
    <section className={styles.box}>
      <header className={styles.cardHeading}>
        <h2>팀원 {team.members.length}명</h2>
        <button
          type="button"
          disabled={busy}
          onClick={() => onEditTeamDeadline({ scope: 'team', id: team.id }, `${team.number}조 전체`)}
        >
          이 조 기한 연장
        </button>
      </header>
      {team.members.length > 0 ? (
        <ul className={styles.members}>
          {team.members.map((member) => (
            <li key={member.id}>
              <strong>{member.name}</strong>
              <small>{member.position}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>팀원을 추가하면 개인 후기 링크를 발급할 수 있습니다.</p>
      )}
      <details>
        <summary>팀원 추가</summary>
        <form
          className={styles.stack}
          onSubmit={(event) => {
            event.preventDefault();
            void onRun(async () => {
              await adminRequest('submissions', {
                action: 'member',
                teamId: team.id,
                name: memberName,
                position: reviewPosition,
              });
              setMemberName('');
              onMemberAdded();
            });
          }}
        >
          <label>
            팀원 이름
            <input
              value={memberName}
              maxLength={160}
              required
              onChange={(event) => setMemberName(event.target.value)}
            />
          </label>
          <label>
            직군
            <select
              value={reviewPosition}
              onChange={(event) => setReviewPosition(event.target.value as typeof reviewPosition)}
            >
              {reviewPositions.map((position) => (
                <option key={position}>{position}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || !memberName.trim()}>
            팀원 저장
          </button>
        </form>
      </details>
    </section>
  );
});
