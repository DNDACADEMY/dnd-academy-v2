import { memo, useState } from 'react';

import {
  type EmailTemplateKind,
  type OnboardingMemberItem,
  otStatuses,
  type OtStatus,
  slackStatuses,
  type SlackStatus,
} from '@/lib/cms/onboarding-contract';

import { positionLabels } from './admissions-fields';
import {
  entrySourceBadge,
  isEligibleForBulkTemplate,
  memberEmailLog,
  otLabels,
  slackLabels,
  templateKindFullLabels,
} from './admissions-onboarding-shared';

import styles from './styles.module.scss';

export type OnboardingMemberRowActions = {
  toggleSelect: (memberId: number) => void;
  saveMemo: (member: OnboardingMemberItem, value: string) => void;
  saveRank: (member: OnboardingMemberItem, rawValue: string) => void;
  changeSlack: (member: OnboardingMemberItem, status: SlackStatus) => void;
  resetSlackAuto: (member: OnboardingMemberItem) => void;
  changeOt: (member: OnboardingMemberItem, status: OtStatus) => void;
  sendEmail: (member: OnboardingMemberItem, kind: EmailTemplateKind, resend: boolean) => void;
  promote: (member: OnboardingMemberItem) => void;
  demote: (member: OnboardingMemberItem) => void;
  withdraw: (member: OnboardingMemberItem) => void;
  restore: (member: OnboardingMemberItem) => void;
  editInternal: (member: OnboardingMemberItem) => void;
  deleteInternal: (member: OnboardingMemberItem) => void;
};

export const AdmissionsOnboardingMemberRow = memo(function AdmissionsOnboardingMemberRow({
  member,
  sectionStage,
  bulkTemplateKind,
  selected,
  busy,
  mailConfigured,
  actions,
}: {
  member: OnboardingMemberItem;
  sectionStage: 'CONFIRMED' | 'INTERNAL' | 'WAITLIST' | 'WITHDRAWN';
  bulkTemplateKind: EmailTemplateKind;
  selected: boolean;
  busy: boolean;
  mailConfigured: boolean;
  actions: OnboardingMemberRowActions;
}) {
  const [memoDraft, setMemoDraft] = useState<string | null>(null);
  const [prevMemo, setPrevMemo] = useState(member.memo);
  if (prevMemo !== member.memo) {
    setPrevMemo(member.memo);
    setMemoDraft(null);
  }

  const [rankDraft, setRankDraft] = useState<string | null>(null);
  const [prevRank, setPrevRank] = useState(member.waitlistRank);
  if (prevRank !== member.waitlistRank) {
    setPrevRank(member.waitlistRank);
    setRankDraft(null);
  }

  const emailInfo = memberEmailLog(member);
  const badge = entrySourceBadge(member);
  const memoValue = memoDraft ?? member.memo;
  const rankValue = rankDraft ?? (member.waitlistRank ? String(member.waitlistRank) : '');
  const canCheck = isEligibleForBulkTemplate(member, bulkTemplateKind);
  const showCheckboxCol =
    sectionStage === 'CONFIRMED' || (sectionStage === 'WAITLIST' && bulkTemplateKind === 'WAITLIST_NOTICE');
  const canDemote =
    member.stage === 'CONFIRMED' &&
    member.entrySource === 'WAITLIST_PROMOTED' &&
    member.waitlistPromotedEmail?.status !== 'SENT';
  const canDelete =
    member.entrySource === 'INTERNAL' &&
    member.initialPassEmail?.status !== 'SENT' &&
    member.waitlistPromotedEmail?.status !== 'SENT';

  function commitMemo() {
    if (memoValue === member.memo) {
      setMemoDraft(null);
      return;
    }
    setMemoDraft(null);
    actions.saveMemo(member, memoValue);
  }

  function commitRank() {
    setRankDraft(null);
    actions.saveRank(member, rankValue);
  }

  return (
    <tr>
      {showCheckboxCol && (
        <td>
          <input
            type="checkbox"
            aria-label={`${member.name} 선택`}
            checked={selected}
            disabled={!canCheck || busy}
            onChange={() => actions.toggleSelect(member.id)}
          />
        </td>
      )}
      <td>
        <div className={styles.onboardingNameCell}>
          <div className={styles.onboardingNameLine}>
            <strong>{member.name}</strong>
            <span className={styles.onboardingBadge} data-tone={badge.tone}>
              {badge.label}
            </span>
          </div>
          <span className={styles.onboardingEmail}>{member.email}</span>
        </div>
      </td>
      <td>{positionLabels[member.position]}</td>
      {sectionStage === 'WAITLIST' && (
        <td>
          <input
            type="number"
            min={1}
            max={1000}
            aria-label={`${member.name} 예비순위`}
            className={styles.onboardingRankInput}
            value={rankValue}
            disabled={busy}
            placeholder="-"
            onChange={(event) => setRankDraft(event.target.value)}
            onBlur={commitRank}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitRank();
              }
            }}
          />
        </td>
      )}
      <td>
        <div className={styles.onboardingCellStack}>
          <select
            aria-label={`${member.name} 슬랙 상태`}
            className={styles.onboardingSlackSelect}
            data-slack={member.slackStatus}
            value={member.slackStatus}
            disabled={busy}
            onChange={(event) => actions.changeSlack(member, event.target.value as SlackStatus)}
          >
            {slackStatuses.map((status) => (
              <option key={status} value={status}>
                {slackLabels[status]}
              </option>
            ))}
          </select>
          {member.slackManualOverride && (
            <button
              type="button"
              className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              title="수동 지정 해제하고 슬랙 자동 판별로 복귀"
              onClick={() => actions.resetSlackAuto(member)}
            >
              자동
            </button>
          )}
        </div>
      </td>
      <td>
        <select
          aria-label={`${member.name} OT 참석`}
          className={styles.onboardingOtSelect}
          data-ot={member.otStatus}
          value={member.otStatus}
          disabled={busy}
          onChange={(event) => actions.changeOt(member, event.target.value as OtStatus)}
        >
          {otStatuses.map((status) => (
            <option key={status} value={status}>
              {otLabels[status]}
            </option>
          ))}
        </select>
      </td>
      <td>
        {member.entrySource === 'INTERNAL' ? (
          <span className={styles.onboardingBadge}>발송 제외</span>
        ) : emailInfo ? (
          <div className={styles.onboardingCellStack}>
            <span
              className={styles.onboardingBadge}
              data-tone={
                emailInfo.log?.status === 'SENT' ? 'success' : emailInfo.log?.status === 'FAILED' ? 'danger' : 'neutral'
              }
              title={emailInfo.log?.errorMessage ?? undefined}
            >
              {emailInfo.log?.status === 'SENT'
                ? '발송 완료'
                : emailInfo.log?.status === 'FAILED'
                  ? '발송 실패'
                  : '미발송'}
            </span>
            {(member.stage === 'CONFIRMED' || member.stage === 'WAITLIST') && (
              <button
                type="button"
                className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
                disabled={busy || !mailConfigured}
                onClick={() => {
                  const resend = emailInfo.log?.status === 'SENT';
                  const mailTypeLabel = templateKindFullLabels[emailInfo.kind];
                  if (
                    !window.confirm(
                      `${member.name}(${member.email})님께 ${mailTypeLabel}을 ${resend ? '재발송' : '발송'}할까요?`,
                    )
                  ) {
                    return;
                  }
                  actions.sendEmail(member, emailInfo.kind, resend);
                }}
              >
                {emailInfo.log?.status === 'SENT' ? '재발송' : '발송'}
              </button>
            )}
          </div>
        ) : (
          <span className={styles.muted}>-</span>
        )}
      </td>
      <td>
        <input
          type="text"
          aria-label={`${member.name} 비고`}
          className={styles.onboardingMemoInput}
          value={memoValue}
          disabled={busy}
          onChange={(event) => setMemoDraft(event.target.value)}
          onBlur={commitMemo}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitMemo();
            }
          }}
          placeholder="메모 입력 후 Enter"
        />
      </td>
      <td>
        <div className={styles.onboardingCellStack}>
          {member.stage === 'WAITLIST' && (
            <button
              type="button"
              className={`${styles.primary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => actions.promote(member)}
            >
              추합 승격
            </button>
          )}
          {canDemote && (
            <button
              type="button"
              className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => actions.demote(member)}
            >
              추합 취소
            </button>
          )}
          {member.stage !== 'WITHDRAWN' ? (
            <button
              type="button"
              className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`${member.name}님을 포기 처리할까요?`)) return;
                actions.withdraw(member);
              }}
            >
              포기
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => actions.restore(member)}
            >
              복구
            </button>
          )}
          {member.entrySource === 'INTERNAL' && (
            <button
              type="button"
              className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => actions.editInternal(member)}
            >
              수정
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className={`${styles.danger} ${styles.onboardingCompactBtn}`}
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`내부 지원자 ${member.name}님을 삭제할까요?`)) return;
                actions.deleteInternal(member);
              }}
            >
              삭제
            </button>
          )}
        </div>
      </td>
    </tr>
  );
});
