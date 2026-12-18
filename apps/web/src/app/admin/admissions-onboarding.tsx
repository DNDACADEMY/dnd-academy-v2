import { useCallback, useEffect, useMemo, useState } from 'react';

import { type AdmissionsState, positions } from '@/lib/cms/admissions-contract';
import {
  type EmailTemplateKind,
  type OnboardingMemberItem,
  type OnboardingWorkspace,
  otStatuses,
  type OtStatus,
  slackStatuses,
  type SlackStatus,
} from '@/lib/cms/onboarding-contract';

import type { AdminCohort } from './admin-route';
import { positionLabels } from './admissions-fields';
import { mutateOnboarding, readOnboarding } from './admissions-onboarding-api';
import { AdmissionsOnboardingAttendance } from './admissions-onboarding-attendance';
import { AdmissionsOnboardingSettings } from './admissions-onboarding-settings';
import { parseInternalApplicantCsv } from './parse-internal-csv';

import styles from './styles.module.scss';

type TrackFilter = 'ALL' | 'DEV' | 'APP' | 'BACKEND' | 'FRONTEND' | 'DESIGNER';
type StageFilter = 'ALL' | 'CONFIRMED' | 'INTERNAL' | 'WAITLIST' | 'WITHDRAWN';

const slackLabels: Record<SlackStatus, string> = {
  PENDING: '미입장',
  JOINED: '입장 완료 (O)',
  DEACTIVATE_NEEDED: '비활성화 필요',
  DEACTIVATED: '비활성화 완료',
};

const otLabels: Record<OtStatus, string> = {
  PENDING: '미확인',
  ATTENDING: '참석 (O)',
  LATE: '늦참',
  ABSENT: '불참',
};

function matchesTrack(position: OnboardingMemberItem['position'], filter: TrackFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'DEV') return position !== 'DESIGNER';
  if (filter === 'APP') return position === 'ANDROID' || position === 'IOS';
  return position === filter;
}

function sourceBadge(member: OnboardingMemberItem): {
  label: string;
  tone: 'info' | 'warning' | 'success' | 'neutral';
} {
  if (member.entrySource === 'INTERNAL') return { label: '내부 지원', tone: 'success' };
  if (member.entrySource === 'WAITLIST_PROMOTED') {
    return { label: member.waitlistRank ? `예비 ${member.waitlistRank} 추합` : '예비 추합', tone: 'warning' };
  }
  if (member.entrySource === 'WAITLIST') {
    return { label: member.waitlistRank ? `예비 ${member.waitlistRank}` : '예비', tone: 'neutral' };
  }
  return { label: '최초 합격', tone: 'info' };
}

function memberEmailLog(member: OnboardingMemberItem) {
  if (member.stage === 'WAITLIST') return { kind: 'WAITLIST_NOTICE' as const, log: member.waitlistNoticeEmail };
  if (member.entrySource === 'INITIAL_PASS') return { kind: 'INITIAL_PASS' as const, log: member.initialPassEmail };
  if (member.entrySource === 'WAITLIST_PROMOTED') {
    return { kind: 'WAITLIST_PROMOTED' as const, log: member.waitlistPromotedEmail };
  }
  return null;
}

export function AdmissionsOnboarding({
  cohort,
  events = [],
}: {
  cohort?: AdminCohort;
  events?: AdmissionsState['events'];
}) {
  const [workspace, setWorkspace] = useState<OnboardingWorkspace | null>(null);
  const [activeView, setActiveView] = useState<'board' | 'attendance'>('board');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [trackFilter, setTrackFilter] = useState<TrackFilter>('ALL');
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedEventId, setSelectedEventId] = useState<number>(
    events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0,
  );
  const [showSyncPanel, setShowSyncPanel] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAddInternal, setShowAddInternal] = useState(false);
  const [editingInternal, setEditingInternal] = useState<OnboardingMemberItem | null>(null);
  const [bulkTemplateKind, setBulkTemplateKind] = useState<EmailTemplateKind>('INITIAL_PASS');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});
  const [rankDrafts, setRankDrafts] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const refreshWorkspace = useCallback(async () => {
    if (!cohort) return;
    const data = await readOnboarding(cohort.id);
    setWorkspace(data);
    setMemoDrafts({});
    setRankDrafts({});
    setSelectedIds([]);
  }, [cohort]);

  useEffect(() => {
    if (!cohort) return;
    const controller = new AbortController();
    readOnboarding(cohort.id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setWorkspace(data);
        setMemoDrafts({});
        setRankDrafts({});
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '조회 실패' });
      });
    return () => controller.abort();
  }, [cohort]);

  async function runAction<T>(task: () => Promise<T>, successMessage: (result: T) => string) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await task();
      await refreshWorkspace();
      setFeedback({ kind: 'success', message: successMessage(result) });
    } catch (error) {
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '요청을 처리하지 못했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  async function runOptimisticAction<T>(
    applyOptimistic: (prev: OnboardingWorkspace) => OnboardingWorkspace,
    task: () => Promise<T>,
    successMessage: (result: T) => string,
    applyConfirmed?: (prev: OnboardingWorkspace, result: T) => OnboardingWorkspace,
  ) {
    const snapshot = workspace;
    if (snapshot) setWorkspace(applyOptimistic(snapshot));
    try {
      const result = await task();
      if (applyConfirmed) {
        setWorkspace((prev) => (prev ? applyConfirmed(prev, result) : prev));
      }
      setFeedback({ kind: 'success', message: successMessage(result) });
    } catch (error) {
      if (snapshot) setWorkspace(snapshot);
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '요청을 처리하지 못했습니다.' });
    }
  }

  function patchMemberInWorkspace(
    prev: OnboardingWorkspace,
    memberId: number,
    patch: Partial<OnboardingMemberItem>,
  ): OnboardingWorkspace {
    const members = prev.members.map((item) => (item.id === memberId ? { ...item, ...patch } : item));
    let slackPending = 0;
    let slackDeactivateNeeded = 0;
    for (const item of members) {
      if (item.stage === 'CONFIRMED' && item.slackStatus === 'PENDING') slackPending += 1;
      if (item.slackStatus === 'DEACTIVATE_NEEDED') slackDeactivateNeeded += 1;
    }
    return {
      ...prev,
      members,
      summary: { ...prev.summary, slackPending, slackDeactivateNeeded },
    };
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filteredMembers = useMemo(
    () =>
      (workspace?.members ?? []).filter((member) => {
        if (!matchesTrack(member.position, trackFilter)) return false;
        if (!normalizedQuery) return true;
        return (
          member.name.toLowerCase().includes(normalizedQuery) ||
          member.email.toLowerCase().includes(normalizedQuery) ||
          member.memo.toLowerCase().includes(normalizedQuery)
        );
      }),
    [workspace, trackFilter, normalizedQuery],
  );

  const confirmedMembers = useMemo(
    () => filteredMembers.filter((member) => member.stage === 'CONFIRMED' && member.entrySource !== 'INTERNAL'),
    [filteredMembers],
  );
  const internalMembers = useMemo(
    () => filteredMembers.filter((member) => member.stage === 'CONFIRMED' && member.entrySource === 'INTERNAL'),
    [filteredMembers],
  );
  const waitlistMembers = useMemo(
    () =>
      filteredMembers
        .filter((member) => member.stage === 'WAITLIST')
        .sort((a, b) => (a.waitlistRank ?? 9999) - (b.waitlistRank ?? 9999) || a.id - b.id),
    [filteredMembers],
  );
  const withdrawnMembers = useMemo(
    () => filteredMembers.filter((member) => member.stage === 'WITHDRAWN'),
    [filteredMembers],
  );

  const unsentIdsForBulk = useMemo(() => {
    if (!workspace) return [];
    return workspace.members
      .filter((member) => {
        if (bulkTemplateKind === 'WAITLIST_NOTICE') {
          return member.stage === 'WAITLIST' && member.waitlistNoticeEmail?.status !== 'SENT';
        }
        if (member.stage !== 'CONFIRMED') return false;
        if (member.entrySource !== bulkTemplateKind) return false;
        const log = bulkTemplateKind === 'INITIAL_PASS' ? member.initialPassEmail : member.waitlistPromotedEmail;
        return log?.status !== 'SENT';
      })
      .map((member) => member.id);
  }, [workspace, bulkTemplateKind]);

  const checkedEligibleIds = useMemo(() => {
    if (!workspace || !selectedIds.length) return [];
    const selectedSet = new Set(selectedIds);
    return workspace.members
      .filter((member) => {
        if (!selectedSet.has(member.id)) return false;
        if (bulkTemplateKind === 'WAITLIST_NOTICE') return member.stage === 'WAITLIST';
        return member.stage === 'CONFIRMED' && member.entrySource === bulkTemplateKind;
      })
      .map((member) => member.id);
  }, [workspace, selectedIds, bulkTemplateKind]);

  const bulkTargetIds = checkedEligibleIds.length ? checkedEligibleIds : unsentIdsForBulk;

  if (!cohort) {
    return <p className={styles.empty}>기수를 먼저 등록해 주세요.</p>;
  }

  function toggleSelect(memberId: number) {
    setSelectedIds((prev) => (prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]));
  }

  function saveMemo(member: OnboardingMemberItem, value: string) {
    if (value === member.memo) return;
    setMemoDrafts((prev) => {
      const next = { ...prev };
      delete next[member.id];
      return next;
    });
    void runOptimisticAction(
      (prev) => patchMemberInWorkspace(prev, member.id, { memo: value }),
      () =>
        mutateOnboarding({
          action: 'update-member',
          cohortId: cohort!.id,
          memberId: member.id,
          memo: value,
        }),
      () => `${member.name} 비고를 저장했습니다.`,
    );
  }

  function saveRank(member: OnboardingMemberItem, rawValue: string) {
    const trimmed = rawValue.trim();
    const nextRank = trimmed ? Number(trimmed) : null;
    if (nextRank !== null && (!Number.isInteger(nextRank) || nextRank < 1 || nextRank > 1000)) {
      setFeedback({ kind: 'error', message: '예비순위는 1~1000 사이 정수로 입력해 주세요.' });
      return;
    }
    if (nextRank === member.waitlistRank) return;
    setRankDrafts((prev) => {
      const next = { ...prev };
      delete next[member.id];
      return next;
    });
    void runOptimisticAction(
      (prev) => patchMemberInWorkspace(prev, member.id, { waitlistRank: nextRank }),
      () =>
        mutateOnboarding({
          action: 'update-member',
          cohortId: cohort!.id,
          memberId: member.id,
          waitlistRank: nextRank,
        }),
      () => `${member.name} 예비순위를 저장했습니다.`,
    );
  }

  function renderMemberRow(
    member: OnboardingMemberItem,
    sectionStage: 'CONFIRMED' | 'INTERNAL' | 'WAITLIST' | 'WITHDRAWN',
  ) {
    const emailInfo = memberEmailLog(member);
    const badge = sourceBadge(member);
    const memoValue = memoDrafts[member.id] ?? member.memo;
    const rankValue = rankDrafts[member.id] ?? (member.waitlistRank ? String(member.waitlistRank) : '');
    const canCheck =
      bulkTemplateKind === 'WAITLIST_NOTICE'
        ? member.stage === 'WAITLIST'
        : member.stage === 'CONFIRMED' && member.entrySource === bulkTemplateKind;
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

    return (
      <tr key={member.id}>
        {showCheckboxCol && (
          <td>
            <input
              type="checkbox"
              aria-label={`${member.name} 선택`}
              checked={selectedIds.includes(member.id)}
              disabled={!canCheck || busy}
              onChange={() => toggleSelect(member.id)}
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
              onChange={(event) => setRankDrafts((prev) => ({ ...prev, [member.id]: event.target.value }))}
              onBlur={() => saveRank(member, rankValue)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  saveRank(member, rankValue);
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
              onChange={(event) => {
                const nextStatus = event.target.value as SlackStatus;
                void runOptimisticAction(
                  (prev) =>
                    patchMemberInWorkspace(prev, member.id, { slackStatus: nextStatus, slackManualOverride: true }),
                  () =>
                    mutateOnboarding({
                      action: 'update-member',
                      cohortId: cohort!.id,
                      memberId: member.id,
                      slackStatus: nextStatus,
                      slackManualOverride: true,
                    }),
                  () => `${member.name} 슬랙 상태를 변경했습니다.`,
                );
              }}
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
                onClick={() =>
                  void runOptimisticAction(
                    (prev) => patchMemberInWorkspace(prev, member.id, { slackManualOverride: false }),
                    () =>
                      mutateOnboarding({
                        action: 'update-member',
                        cohortId: cohort!.id,
                        memberId: member.id,
                        slackManualOverride: false,
                      }),
                    () => `${member.name} 슬랙 자동 판별로 복귀했습니다.`,
                  )
                }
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
            onChange={(event) => {
              const nextOt = event.target.value as OtStatus;
              void runOptimisticAction(
                (prev) => patchMemberInWorkspace(prev, member.id, { otStatus: nextOt }),
                () =>
                  mutateOnboarding({
                    action: 'update-member',
                    cohortId: cohort!.id,
                    memberId: member.id,
                    otStatus: nextOt,
                  }),
                () => `${member.name} OT 참석 여부를 저장했습니다.`,
              );
            }}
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
                  emailInfo.log?.status === 'SENT'
                    ? 'success'
                    : emailInfo.log?.status === 'FAILED'
                      ? 'danger'
                      : 'neutral'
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
                  disabled={busy || !workspace?.mailConfigured}
                  onClick={() => {
                    const resend = emailInfo.log?.status === 'SENT';
                    const mailTypeLabel =
                      emailInfo.kind === 'WAITLIST_NOTICE'
                        ? '예비 합격 안내 메일'
                        : emailInfo.kind === 'WAITLIST_PROMOTED'
                          ? '예비 추합 안내 메일'
                          : '최초 합격 안내 메일';
                    if (
                      !window.confirm(
                        `${member.name}(${member.email})님께 ${mailTypeLabel}을 ${resend ? '재발송' : '발송'}할까요?`,
                      )
                    ) {
                      return;
                    }
                    void runAction(
                      () =>
                        mutateOnboarding<{ sent: number; failed: number }>({
                          action: 'send-emails',
                          cohortId: cohort!.id,
                          templateKind: emailInfo.kind,
                          memberIds: [member.id],
                          resend,
                        }),
                      (res) =>
                        res.sent
                          ? `${member.name}님께 메일을 발송했습니다.`
                          : `${member.name}님 메일 발송에 실패했습니다.`,
                    );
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
            onChange={(event) => setMemoDrafts((prev) => ({ ...prev, [member.id]: event.target.value }))}
            onBlur={() => saveMemo(member, memoValue)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                saveMemo(member, memoValue);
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
                onClick={() =>
                  void runAction(
                    () => mutateOnboarding({ action: 'promote', cohortId: cohort!.id, memberId: member.id }),
                    () => `${member.name}님을 추합 승격했습니다.`,
                  )
                }
              >
                추합 승격
              </button>
            )}
            {canDemote && (
              <button
                type="button"
                className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => mutateOnboarding({ action: 'demote', cohortId: cohort!.id, memberId: member.id }),
                    () => `${member.name}님을 예비로 되돌렸습니다.`,
                  )
                }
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
                  void runAction(
                    () => mutateOnboarding({ action: 'withdraw', cohortId: cohort!.id, memberId: member.id }),
                    () => `${member.name}님을 포기 처리했습니다.`,
                  );
                }}
              >
                포기
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => mutateOnboarding({ action: 'restore', cohortId: cohort!.id, memberId: member.id }),
                    () => `${member.name}님을 복구했습니다.`,
                  )
                }
              >
                복구
              </button>
            )}
            {member.entrySource === 'INTERNAL' && (
              <button
                type="button"
                className={`${styles.secondary} ${styles.onboardingCompactBtn}`}
                disabled={busy}
                onClick={() => setEditingInternal(member)}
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
                  void runAction(
                    () => mutateOnboarding({ action: 'delete-member', cohortId: cohort!.id, memberId: member.id }),
                    () => `${member.name}님을 삭제했습니다.`,
                  );
                }}
              >
                삭제
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  const visibleSections = [
    {
      stage: 'CONFIRMED' as const,
      title: `확정 합류자 (${confirmedMembers.length}명)`,
      rows: confirmedMembers,
    },
    {
      stage: 'INTERNAL' as const,
      title: `내부 지원자 (${internalMembers.length}명)`,
      rows: internalMembers,
    },
    { stage: 'WAITLIST' as const, title: `예비자 (${waitlistMembers.length}명)`, rows: waitlistMembers },
    { stage: 'WITHDRAWN' as const, title: `포기자 (${withdrawnMembers.length}명)`, rows: withdrawnMembers },
  ].filter((section) => stageFilter === 'ALL' || stageFilter === section.stage);

  return (
    <div className={styles.onboardingWrap}>
      <div className={styles.onboardingModeBar} role="tablist" aria-label="온보딩 화면 전환">
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'board'}
          className={`${styles.mailEditorTab} ${activeView === 'board' ? styles.mailEditorTabActive : ''}`}
          onClick={() => setActiveView('board')}
        >
          온보딩 보드
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'attendance'}
          className={`${styles.mailEditorTab} ${activeView === 'attendance' ? styles.mailEditorTabActive : ''}`}
          onClick={() => setActiveView('attendance')}
        >
          출석부 (날짜별{workspace?.attendanceSessions.length ? ` · ${workspace.attendanceSessions.length}` : ''})
        </button>
      </div>

      {feedback && (
        <div
          className={styles.onboardingToast}
          data-tone={feedback.kind}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            className={styles.onboardingToastClose}
            aria-label="알림 닫기"
            onClick={() => setFeedback(null)}
          >
            ×
          </button>
        </div>
      )}

      {activeView === 'attendance' ? (
        workspace ? (
          <AdmissionsOnboardingAttendance
            cohortOrdinal={cohort.ordinal}
            members={workspace.members}
            sessions={workspace.attendanceSessions}
            busy={busy}
            onCreateSession={async (sessionDate, title) =>
              runAction(
                () =>
                  mutateOnboarding({ action: 'create-attendance-session', cohortId: cohort.id, sessionDate, title }),
                () => `${sessionDate} ${title} 출석부 회차를 추가했습니다.`,
              )
            }
            onDeleteSession={async (sessionId, label) =>
              runAction(
                () => mutateOnboarding({ action: 'delete-attendance-session', cohortId: cohort.id, sessionId }),
                () => `${label} 출석부 회차를 삭제했습니다.`,
              )
            }
            onToggleAttendance={async (sessionId, memberId, memberName, attended) => {
              const optimisticTime = new Date().toISOString();
              await runOptimisticAction<{ outcome: 'saved'; attended: boolean; checkedInAt: string | null }>(
                (prev) => ({
                  ...prev,
                  attendanceSessions: prev.attendanceSessions.map((session) => {
                    if (session.id !== sessionId) return session;
                    const nextCheckedIn = { ...session.checkedIn };
                    if (attended) {
                      nextCheckedIn[memberId] = optimisticTime;
                    } else {
                      delete nextCheckedIn[memberId];
                    }
                    return { ...session, checkedIn: nextCheckedIn };
                  }),
                }),
                () =>
                  mutateOnboarding({
                    action: 'toggle-attendance',
                    cohortId: cohort.id,
                    sessionId,
                    memberId,
                    attended,
                  }),
                () => `${memberName}님을 ${attended ? '출석 처리' : '미출석으로 변경'}했습니다.`,
                (prev, result) => ({
                  ...prev,
                  attendanceSessions: prev.attendanceSessions.map((session) => {
                    if (session.id !== sessionId) return session;
                    const nextCheckedIn = { ...session.checkedIn };
                    if (result.attended && result.checkedInAt) {
                      nextCheckedIn[memberId] = result.checkedInAt;
                    } else {
                      delete nextCheckedIn[memberId];
                    }
                    return { ...session, checkedIn: nextCheckedIn };
                  }),
                }),
              );
            }}
          />
        ) : !feedback ? (
          <p className={styles.empty}>출석부를 불러오는 중입니다...</p>
        ) : null
      ) : (
        <>
          {workspace && (
            <section className={styles.card} aria-label="온보딩 요약">
              <div className={styles.onboardingKpiGrid}>
                <div className={styles.onboardingKpiCard}>
                  <span className={styles.onboardingKpiLabel}>{cohort.ordinal}기 확정 합류</span>
                  <span className={styles.onboardingKpiValue}>{workspace.summary.confirmed}명</span>
                </div>
                <div className={styles.onboardingKpiCard}>
                  <span className={styles.onboardingKpiLabel}>예비 대기</span>
                  <span className={styles.onboardingKpiValue}>{workspace.summary.waitlist}명</span>
                </div>
                <div className={styles.onboardingKpiCard}>
                  <span className={styles.onboardingKpiLabel}>포기 / 이탈</span>
                  <span className={styles.onboardingKpiValue}>{workspace.summary.withdrawn}명</span>
                </div>
                <div
                  className={styles.onboardingKpiCard}
                  data-tone={workspace.summary.emailUnsent > 0 ? 'warning' : undefined}
                >
                  <span className={styles.onboardingKpiLabel}>메일 미발송</span>
                  <span className={styles.onboardingKpiValue}>{workspace.summary.emailUnsent}명</span>
                </div>
                <div
                  className={styles.onboardingKpiCard}
                  data-tone={
                    workspace.summary.slackDeactivateNeeded > 0
                      ? 'danger'
                      : workspace.summary.slackPending > 0
                        ? 'warning'
                        : undefined
                  }
                >
                  <span className={styles.onboardingKpiLabel}>슬랙 미입장 / 비활성화</span>
                  <span className={styles.onboardingKpiValue}>
                    {workspace.summary.slackPending} / {workspace.summary.slackDeactivateNeeded}
                  </span>
                </div>
              </div>

              <div className={styles.onboardingTrackStrip}>
                {(
                  [
                    ['APP', 'APP (Android·iOS)'],
                    ['BACKEND', '백엔드'],
                    ['FRONTEND', '프론트엔드'],
                    ['DESIGNER', '디자인'],
                  ] as const
                ).map(([key, label]) => {
                  const stat = workspace.summary.byTrack[key];
                  return (
                    <span key={key} className={styles.onboardingTrackChip}>
                      <strong>{label}</strong>
                      <span>
                        확정 {stat.confirmed} · 예비 {stat.waitlist} · 포기 {stat.withdrawn}
                      </span>
                    </span>
                  );
                })}
              </div>
            </section>
          )}

          <section className={`${styles.card} ${styles.onboardingToolbar}`} aria-label="온보딩 도구">
            <div className={styles.onboardingToolbarRow}>
              <div className={styles.onboardingFilterGroup}>
                <select
                  aria-label="직군 필터"
                  value={trackFilter}
                  onChange={(event) => setTrackFilter(event.target.value as TrackFilter)}
                >
                  <option value="ALL">전체 직군</option>
                  <option value="DEV">개발 (전체)</option>
                  <option value="APP">APP (Android/iOS)</option>
                  <option value="BACKEND">백엔드</option>
                  <option value="FRONTEND">프론트엔드</option>
                  <option value="DESIGNER">디자인</option>
                </select>
                <select
                  aria-label="상태 구역 필터"
                  value={stageFilter}
                  onChange={(event) => setStageFilter(event.target.value as StageFilter)}
                >
                  <option value="ALL">전체 구역</option>
                  <option value="CONFIRMED">확정 합류자만</option>
                  <option value="INTERNAL">내부 지원자만</option>
                  <option value="WAITLIST">예비자만</option>
                  <option value="WITHDRAWN">포기자만</option>
                </select>
                <input
                  type="search"
                  aria-label="온보딩 인원 검색"
                  className={styles.onboardingSearch}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="이름·이메일·비고 검색"
                />
              </div>

              <div className={styles.buttons}>
                <button type="button" className={styles.secondary} onClick={() => setShowSyncPanel((prev) => !prev)}>
                  발표 결과 불러오기
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy || !workspace?.slackConfigured}
                  onClick={() =>
                    void runAction(
                      () =>
                        mutateOnboarding<{
                          checked: number;
                          joined: number;
                          deactivateNeeded: number;
                          deactivated: number;
                        }>({
                          action: 'sync-slack',
                          cohortId: cohort.id,
                        }),
                      (res) =>
                        `슬랙 동기화 완료 (${res.checked}명 확인: 입장 ${res.joined}, 비활성화 필요 ${res.deactivateNeeded}, 완료 ${res.deactivated})`,
                    )
                  }
                >
                  슬랙 입장 동기화
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setShowSettings((prev) => !prev);
                    setShowAddInternal(false);
                    setShowSyncPanel(false);
                  }}
                >
                  {showSettings ? '메일 · 슬랙 설정 닫기' : '메일 · 슬랙 설정'}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setShowAddInternal((prev) => !prev);
                    setShowSettings(false);
                    setShowSyncPanel(false);
                  }}
                >
                  {showAddInternal ? '내부 지원자 닫기' : '+ 내부 지원자'}
                </button>
              </div>
            </div>

            <div className={styles.onboardingBulkBar}>
              <div className={styles.onboardingFilterGroup}>
                <select
                  aria-label="일괄 발송 템플릿"
                  value={bulkTemplateKind}
                  onChange={(event) => {
                    setBulkTemplateKind(event.target.value as EmailTemplateKind);
                    setSelectedIds([]);
                  }}
                >
                  <option value="INITIAL_PASS">최초 합격 안내 메일</option>
                  <option value="WAITLIST_NOTICE">예비 합격 안내 메일</option>
                  <option value="WAITLIST_PROMOTED">예비 추합 안내 메일</option>
                </select>
                <span className={styles.muted}>
                  {checkedEligibleIds.length
                    ? `선택한 ${checkedEligibleIds.length}명 대상`
                    : bulkTemplateKind === 'WAITLIST_NOTICE'
                      ? `예비 미발송 대상자 ${unsentIdsForBulk.length}명`
                      : `미발송 대상자 ${unsentIdsForBulk.length}명 (내부 지원자 자동 제외)`}
                </span>
              </div>
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !workspace?.mailConfigured || !bulkTargetIds.length}
                onClick={() => {
                  const kindLabel =
                    bulkTemplateKind === 'INITIAL_PASS'
                      ? '최초 합격'
                      : bulkTemplateKind === 'WAITLIST_NOTICE'
                        ? '예비 합격'
                        : '예비 추합';
                  const scopeLabel = checkedEligibleIds.length ? '선택한' : '미발송';
                  if (
                    !window.confirm(
                      `${scopeLabel} ${kindLabel} 대상자 ${bulkTargetIds.length}명에게 메일을 발송할까요?`,
                    )
                  ) {
                    return;
                  }
                  void runAction(
                    () =>
                      mutateOnboarding<{ sent: number; failed: number; skipped: number }>({
                        action: 'send-emails',
                        cohortId: cohort.id,
                        templateKind: bulkTemplateKind,
                        memberIds: bulkTargetIds,
                      }),
                    (res) => `메일 발송 완료: 성공 ${res.sent}건, 실패 ${res.failed}건, 제외 ${res.skipped}건`,
                  );
                }}
              >
                {checkedEligibleIds.length
                  ? `선택 메일 발송 (${checkedEligibleIds.length}명)`
                  : `미발송 메일 일괄 발송 (${unsentIdsForBulk.length}명)`}
              </button>
            </div>
          </section>

          {showSyncPanel && (
            <section className={styles.card} aria-label="발표 결과 불러오기">
              <div className={styles.cardHeading}>
                <h2>발표 결과에서 불러오기</h2>
                <p>
                  선택한 발표 이벤트의 합격자·예비자를 온보딩 보드로 가져옵니다. 이미 있는 인원의 상태·메모는
                  유지됩니다.
                </p>
              </div>
              <div className={styles.buttons}>
                <select
                  aria-label="불러올 발표 이벤트"
                  value={selectedEventId}
                  disabled={busy || !events.length}
                  onChange={(event) => setSelectedEventId(Number(event.target.value))}
                >
                  {!events.length && <option value={0}>발표 이벤트 없음</option>}
                  {events.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy || !selectedEventId}
                  onClick={() =>
                    void runAction(
                      () =>
                        mutateOnboarding<{ imported: number; skipped: number }>({
                          action: 'sync-from-event',
                          cohortId: cohort.id,
                          eventId: selectedEventId,
                        }),
                      (res) => `발표 결과에서 ${res.imported}명을 불러왔습니다. (기존 ${res.skipped}명 유지)`,
                    )
                  }
                >
                  불러오기 실행
                </button>
              </div>
            </section>
          )}

          {showSettings && workspace && (
            <AdmissionsOnboardingSettings
              key={workspace.settings.updatedAt ?? 'default'}
              cohortOrdinal={cohort.ordinal}
              settings={workspace.settings}
              mailConfigured={workspace.mailConfigured}
              busy={busy}
              onSave={async (input) =>
                runAction(
                  () => mutateOnboarding({ action: 'save-settings', cohortId: cohort.id, ...input }),
                  () => '메일 · 슬랙 설정을 저장했습니다.',
                )
              }
              onTestEmail={async (templateKind, toEmail) =>
                runAction(
                  () => mutateOnboarding({ action: 'send-test-email', cohortId: cohort.id, templateKind, toEmail }),
                  () => `${toEmail}로 테스트 메일을 발송했습니다.`,
                )
              }
            />
          )}

          {showAddInternal && (
            <section className={styles.card} aria-label="내부 지원자 추가">
              <div className={styles.cardHeading}>
                <h2>내부 지원자 등록 (CSV 일괄 · 개별)</h2>
                <p>
                  내부 지원자는 즉시 합격(확정 합류)으로 등록되며 자동 합격 메일 발송 대상에서는 제외됩니다. 구글 폼
                  응답 CSV를 그대로 올리거나 개별 입력할 수 있습니다.
                </p>
              </div>
              <form
                className={styles.form}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const file = new FormData(form).get('internalCsv');
                  if (!(file instanceof File) || !file.size || file.size > 1024 * 1024) {
                    setFeedback({ kind: 'error', message: '1 MiB 이하 내부 지원자 CSV 파일을 선택해 주세요.' });
                    return;
                  }
                  try {
                    const rows = parseInternalApplicantCsv(await file.text());
                    if (!window.confirm(`내부 지원자 ${rows.length}명을 일괄 등록할까요?`)) return;
                    await runAction(
                      () =>
                        mutateOnboarding<{ imported: number; updated: number; skipped: number }>({
                          action: 'import-internals',
                          cohortId: cohort.id,
                          rows,
                        }),
                      (res) =>
                        `내부 지원자 반영 완료: 신규 ${res.imported}명, 갱신 ${res.updated}명, 유지 ${res.skipped}명`,
                    );
                    form.reset();
                    setShowAddInternal(false);
                  } catch (error) {
                    setFeedback({
                      kind: 'error',
                      message: error instanceof Error ? error.message : '내부 지원자 CSV를 확인해 주세요.',
                    });
                  }
                }}
              >
                <fieldset disabled={busy} className={styles.fields}>
                  <label>
                    내부 지원자 CSV 일괄 업로드 (구글 폼 응답 CSV 그대로 가능)
                    <input type="file" name="internalCsv" accept=".csv,text/csv" required />
                  </label>
                  <div className={styles.buttons}>
                    <button type="submit" className={styles.primary}>
                      내부 지원자 CSV 일괄 등록
                    </button>
                  </div>
                </fieldset>
              </form>
              <form
                className={styles.form}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const data = new FormData(form);
                  const position = positions.find((value) => value === data.get('position'));
                  if (!position) return;
                  await runAction(
                    () =>
                      mutateOnboarding({
                        action: 'add-internal',
                        cohortId: cohort.id,
                        name: String(data.get('name')),
                        email: String(data.get('email')),
                        position,
                        memo: String(data.get('memo') ?? ''),
                      }),
                    () => '내부 지원자를 추가했습니다.',
                  );
                  form.reset();
                  setShowAddInternal(false);
                }}
              >
                <fieldset disabled={busy} className={styles.fields}>
                  <div className={styles.grid}>
                    <label>
                      이름 <input name="name" required maxLength={160} />
                    </label>
                    <label>
                      이메일 <input name="email" type="email" required maxLength={254} />
                    </label>
                    <label>
                      직군{' '}
                      <select name="position" defaultValue="BACKEND">
                        {positions.map((pos) => (
                          <option key={pos} value={pos}>
                            {positionLabels[pos]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      비고 <input name="memo" maxLength={500} />
                    </label>
                  </div>
                  <div className={styles.buttons}>
                    <button type="submit" className={styles.primary}>
                      내부 지원자 등록
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
          )}

          {editingInternal && (
            <section className={styles.card} aria-label="내부 지원자 수정">
              <div className={styles.cardHeading}>
                <h2>내부 지원자 정보 수정</h2>
              </div>
              <form
                key={editingInternal.id}
                className={styles.form}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const position = positions.find((value) => value === data.get('position'));
                  if (!position) return;
                  await runAction(
                    () =>
                      mutateOnboarding({
                        action: 'update-internal',
                        cohortId: cohort.id,
                        memberId: editingInternal.id,
                        name: String(data.get('name')),
                        email: String(data.get('email')),
                        position,
                      }),
                    () => '내부 지원자 정보를 수정했습니다.',
                  );
                  setEditingInternal(null);
                }}
              >
                <fieldset disabled={busy} className={styles.fields}>
                  <div className={styles.grid}>
                    <label>
                      이름 <input name="name" defaultValue={editingInternal.name} required maxLength={160} />
                    </label>
                    <label>
                      이메일{' '}
                      <input name="email" type="email" defaultValue={editingInternal.email} required maxLength={254} />
                    </label>
                    <label>
                      직군{' '}
                      <select name="position" defaultValue={editingInternal.position}>
                        {positions.map((pos) => (
                          <option key={pos} value={pos}>
                            {positionLabels[pos]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className={styles.buttons}>
                    <button type="submit" className={styles.primary}>
                      수정 저장
                    </button>
                    <button type="button" className={styles.secondary} onClick={() => setEditingInternal(null)}>
                      취소
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
          )}

          {!workspace && !feedback ? (
            <p className={styles.empty}>온보딩 현황을 불러오는 중입니다...</p>
          ) : (
            visibleSections.map(({ stage, title, rows }) => (
              <section key={stage} className={styles.card}>
                <div className={styles.cardHeading}>
                  <h2>{title}</h2>
                </div>
                {rows.length ? (
                  <div className={styles.onboardingTableWrap}>
                    <table className={styles.onboardingTable}>
                      <thead>
                        <tr>
                          {(stage === 'CONFIRMED' ||
                            (stage === 'WAITLIST' && bulkTemplateKind === 'WAITLIST_NOTICE')) && (
                            <th aria-label="선택">선택</th>
                          )}
                          <th>지원자</th>
                          <th>직군</th>
                          {stage === 'WAITLIST' && <th>예비순위</th>}
                          <th>슬랙</th>
                          <th>지원서 OT</th>
                          <th>메일</th>
                          <th>비고</th>
                          <th>관리</th>
                        </tr>
                      </thead>
                      <tbody>{rows.map((member) => renderMemberRow(member, stage))}</tbody>
                    </table>
                  </div>
                ) : (
                  <p className={styles.empty}>해당 인원이 없습니다.</p>
                )}
              </section>
            ))
          )}
        </>
      )}
    </div>
  );
}
