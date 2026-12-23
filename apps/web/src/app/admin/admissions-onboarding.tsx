import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import type { AdmissionsState } from '@/lib/cms/admissions-contract';
import type {
  EmailTemplateKind,
  OnboardingMemberItem,
  OnboardingWorkspace,
  OtStatus,
  SlackStatus,
} from '@/lib/cms/onboarding-contract';

import type { AdminCohort } from './admin-route';
import { mutateOnboarding, readOnboarding } from './admissions-onboarding-api';
import { AdmissionsOnboardingAttendance } from './admissions-onboarding-attendance';
import { AddInternalApplicantPanel, EditInternalApplicantPanel } from './admissions-onboarding-internal-forms';
import { AdmissionsOnboardingMemberRow, type OnboardingMemberRowActions } from './admissions-onboarding-member-row';
import { AdmissionsOnboardingSettings } from './admissions-onboarding-settings';
import {
  isEligibleForBulkTemplate,
  matchesTrack,
  patchMemberInWorkspace,
  type StageFilter,
  type TrackFilter,
} from './admissions-onboarding-shared';
import { AdmissionsOnboardingSlackDmPanel } from './admissions-onboarding-slack-dm';
import { AdmissionsOnboardingSummary } from './admissions-onboarding-summary';
import {
  AdmissionsOnboardingSyncPanel,
  AdmissionsOnboardingToolbar,
  type OnboardingDrawer,
} from './admissions-onboarding-toolbar';

import styles from './styles.module.scss';

export function AdmissionsOnboarding({
  cohort,
  events = [],
  initialWorkspace,
}: {
  cohort?: AdminCohort;
  events?: AdmissionsState['events'];
  initialWorkspace?: OnboardingWorkspace | null;
}) {
  const [workspace, setWorkspace] = useState<OnboardingWorkspace | null>(initialWorkspace ?? null);
  const [activeView, setActiveView] = useState<'board' | 'attendance'>('board');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [trackFilter, setTrackFilter] = useState<TrackFilter>('ALL');
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedEventId, setSelectedEventId] = useState<number>(
    events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0,
  );
  const [activeDrawer, setActiveDrawer] = useState<OnboardingDrawer>(null);
  const [editingInternal, setEditingInternal] = useState<OnboardingMemberItem | null>(null);
  const [bulkTemplateKind, setBulkTemplateKind] = useState<EmailTemplateKind>('INITIAL_PASS');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const busyRef = useRef(false);
  const cohortId = cohort?.id;

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const refreshWorkspace = useCallback(async () => {
    if (!cohortId) return;
    const data = await readOnboarding(cohortId);
    setWorkspace(data);
    setSelectedIds(new Set());
  }, [cohortId]);

  useEffect(() => {
    if (!cohortId || initialWorkspace) return;
    const controller = new AbortController();
    readOnboarding(cohortId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setWorkspace(data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '조회 실패' });
      });
    return () => controller.abort();
  }, [cohortId, initialWorkspace]);

  const runAction = useCallback(
    async <T,>(task: () => Promise<T>, successMessage: (result: T) => string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setFeedback(null);
      try {
        const result = await task();
        await refreshWorkspace();
        setFeedback({ kind: 'success', message: successMessage(result) });
      } catch (error) {
        setFeedback({
          kind: 'error',
          message: error instanceof Error ? error.message : '요청을 처리하지 못했습니다.',
        });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [refreshWorkspace],
  );

  const runOptimisticAction = useCallback(
    async <T,>(
      applyOptimistic: (prev: OnboardingWorkspace) => OnboardingWorkspace,
      task: () => Promise<T>,
      successMessage: (result: T) => string,
      applyConfirmed?: (prev: OnboardingWorkspace, result: T) => OnboardingWorkspace,
    ) => {
      let snapshot: OnboardingWorkspace | null = null;
      setWorkspace((prev) => {
        snapshot = prev;
        return prev ? applyOptimistic(prev) : prev;
      });
      try {
        const result = await task();
        if (applyConfirmed) {
          setWorkspace((prev) => (prev ? applyConfirmed(prev, result) : prev));
        }
        setFeedback({ kind: 'success', message: successMessage(result) });
      } catch (error) {
        if (snapshot) setWorkspace(snapshot);
        setFeedback({
          kind: 'error',
          message: error instanceof Error ? error.message : '요청을 처리하지 못했습니다.',
        });
      }
    },
    [],
  );

  const normalizedQuery = deferredQuery.trim().toLowerCase();
  const { confirmedMembers, internalMembers, waitlistMembers, withdrawnMembers } = useMemo(() => {
    const confirmed: OnboardingMemberItem[] = [];
    const internal: OnboardingMemberItem[] = [];
    const waitlist: OnboardingMemberItem[] = [];
    const withdrawn: OnboardingMemberItem[] = [];

    for (const member of workspace?.members ?? []) {
      if (!matchesTrack(member.position, trackFilter)) continue;
      if (
        normalizedQuery &&
        !member.name.toLowerCase().includes(normalizedQuery) &&
        !member.email.toLowerCase().includes(normalizedQuery) &&
        !member.memo.toLowerCase().includes(normalizedQuery)
      ) {
        continue;
      }
      if (member.stage === 'CONFIRMED') {
        if (member.entrySource === 'INTERNAL') internal.push(member);
        else confirmed.push(member);
      } else if (member.stage === 'WAITLIST') {
        waitlist.push(member);
      } else if (member.stage === 'WITHDRAWN') {
        withdrawn.push(member);
      }
    }

    waitlist.sort((a, b) => (a.waitlistRank ?? 9999) - (b.waitlistRank ?? 9999) || a.id - b.id);
    return {
      confirmedMembers: confirmed,
      internalMembers: internal,
      waitlistMembers: waitlist,
      withdrawnMembers: withdrawn,
    };
  }, [workspace, trackFilter, normalizedQuery]);

  const unsentIdsForBulk = useMemo(() => {
    if (!workspace) return [];
    const ids: number[] = [];
    for (const member of workspace.members) {
      if (!isEligibleForBulkTemplate(member, bulkTemplateKind)) continue;
      const log =
        bulkTemplateKind === 'WAITLIST_NOTICE'
          ? member.waitlistNoticeEmail
          : bulkTemplateKind === 'INITIAL_PASS'
            ? member.initialPassEmail
            : member.waitlistPromotedEmail;
      if (log?.status !== 'SENT') ids.push(member.id);
    }
    return ids;
  }, [workspace, bulkTemplateKind]);

  const checkedEligibleIds = useMemo(() => {
    if (!workspace || selectedIds.size === 0) return [];
    const ids: number[] = [];
    for (const member of workspace.members) {
      if (selectedIds.has(member.id) && isEligibleForBulkTemplate(member, bulkTemplateKind)) {
        ids.push(member.id);
      }
    }
    return ids;
  }, [workspace, selectedIds, bulkTemplateKind]);

  const bulkTargetIds = checkedEligibleIds.length ? checkedEligibleIds : unsentIdsForBulk;

  const rowActions = useMemo<OnboardingMemberRowActions>(
    () => ({
      toggleSelect: (memberId) => {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(memberId)) next.delete(memberId);
          else next.add(memberId);
          return next;
        });
      },
      saveMemo: (member, value) => {
        if (!cohortId || value === member.memo) return;
        void runOptimisticAction(
          (prev) => patchMemberInWorkspace(prev, member.id, { memo: value }),
          () => mutateOnboarding({ action: 'update-member', cohortId, memberId: member.id, memo: value }),
          () => `${member.name} 비고를 저장했습니다.`,
        );
      },
      saveRank: (member, rawValue) => {
        if (!cohortId) return;
        const trimmed = rawValue.trim();
        const nextRank = trimmed ? Number(trimmed) : null;
        if (nextRank !== null && (!Number.isInteger(nextRank) || nextRank < 1 || nextRank > 1000)) {
          setFeedback({ kind: 'error', message: '예비순위는 1~1000 사이 정수로 입력해 주세요.' });
          return;
        }
        if (nextRank === member.waitlistRank) return;
        void runOptimisticAction(
          (prev) => patchMemberInWorkspace(prev, member.id, { waitlistRank: nextRank }),
          () => mutateOnboarding({ action: 'update-member', cohortId, memberId: member.id, waitlistRank: nextRank }),
          () => `${member.name} 예비순위를 저장했습니다.`,
        );
      },
      changeSlack: (member, slackStatus: SlackStatus) => {
        if (!cohortId) return;
        void runOptimisticAction(
          (prev) => patchMemberInWorkspace(prev, member.id, { slackStatus, slackManualOverride: true }),
          () =>
            mutateOnboarding({
              action: 'update-member',
              cohortId,
              memberId: member.id,
              slackStatus,
              slackManualOverride: true,
            }),
          () => `${member.name} 슬랙 상태를 변경했습니다.`,
        );
      },
      resetSlackAuto: (member) => {
        if (!cohortId) return;
        void runOptimisticAction(
          (prev) => patchMemberInWorkspace(prev, member.id, { slackManualOverride: false }),
          () =>
            mutateOnboarding({
              action: 'update-member',
              cohortId,
              memberId: member.id,
              slackManualOverride: false,
            }),
          () => `${member.name} 슬랙 자동 판별로 복귀했습니다.`,
        );
      },
      changeOt: (member, otStatus: OtStatus) => {
        if (!cohortId) return;
        void runOptimisticAction(
          (prev) => patchMemberInWorkspace(prev, member.id, { otStatus }),
          () => mutateOnboarding({ action: 'update-member', cohortId, memberId: member.id, otStatus }),
          () => `${member.name} OT 참석 여부를 저장했습니다.`,
        );
      },
      sendEmail: (member, templateKind, resend) => {
        if (!cohortId) return;
        void runAction(
          () =>
            mutateOnboarding<{ sent: number; failed: number }>({
              action: 'send-emails',
              cohortId,
              templateKind,
              memberIds: [member.id],
              resend,
            }),
          (res) =>
            res.sent ? `${member.name}님께 메일을 발송했습니다.` : `${member.name}님 메일 발송에 실패했습니다.`,
        );
      },
      promote: (member) => {
        if (!cohortId) return;
        void runAction(
          () => mutateOnboarding({ action: 'promote', cohortId, memberId: member.id }),
          () => `${member.name}님을 추합 승격했습니다.`,
        );
      },
      demote: (member) => {
        if (!cohortId) return;
        void runAction(
          () => mutateOnboarding({ action: 'demote', cohortId, memberId: member.id }),
          () => `${member.name}님을 예비로 되돌렸습니다.`,
        );
      },
      withdraw: (member) => {
        if (!cohortId) return;
        void runAction(
          () => mutateOnboarding({ action: 'withdraw', cohortId, memberId: member.id }),
          () => `${member.name}님을 포기 처리했습니다.`,
        );
      },
      restore: (member) => {
        if (!cohortId) return;
        void runAction(
          () => mutateOnboarding({ action: 'restore', cohortId, memberId: member.id }),
          () => `${member.name}님을 복구했습니다.`,
        );
      },
      editInternal: (member) => setEditingInternal(member),
      deleteInternal: (member) => {
        if (!cohortId) return;
        void runAction(
          () => mutateOnboarding({ action: 'delete-member', cohortId, memberId: member.id }),
          () => `${member.name}님을 삭제했습니다.`,
        );
      },
    }),
    [cohortId, runAction, runOptimisticAction],
  );

  if (!cohort) {
    return <p className={styles.empty}>기수를 먼저 등록해 주세요.</p>;
  }

  const visibleSections = [
    { stage: 'CONFIRMED' as const, title: `확정 합류자 (${confirmedMembers.length}명)`, rows: confirmedMembers },
    { stage: 'INTERNAL' as const, title: `내부 지원자 (${internalMembers.length}명)`, rows: internalMembers },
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
              const applySessionUpdate = (prev: OnboardingWorkspace, checkedInAt: string | null) => ({
                ...prev,
                attendanceSessions: prev.attendanceSessions.map((session) => {
                  if (session.id !== sessionId) return session;
                  const nextCheckedIn = { ...session.checkedIn };
                  if (checkedInAt) {
                    nextCheckedIn[memberId] = checkedInAt;
                  } else {
                    delete nextCheckedIn[memberId];
                  }
                  return { ...session, checkedIn: nextCheckedIn };
                }),
              });
              await runOptimisticAction<{ outcome: 'saved'; attended: boolean; checkedInAt: string | null }>(
                (prev) => applySessionUpdate(prev, attended ? optimisticTime : null),
                () =>
                  mutateOnboarding({
                    action: 'toggle-attendance',
                    cohortId: cohort.id,
                    sessionId,
                    memberId,
                    attended,
                  }),
                () => `${memberName}님을 ${attended ? '출석 처리' : '미출석으로 변경'}했습니다.`,
                (prev, result) => applySessionUpdate(prev, result.attended ? result.checkedInAt : null),
              );
            }}
          />
        ) : !feedback ? (
          <p className={styles.empty}>출석부를 불러오는 중입니다...</p>
        ) : null
      ) : (
        <>
          {workspace && <AdmissionsOnboardingSummary cohortOrdinal={cohort.ordinal} summary={workspace.summary} />}

          <AdmissionsOnboardingToolbar
            trackFilter={trackFilter}
            stageFilter={stageFilter}
            query={query}
            activeDrawer={activeDrawer}
            busy={busy}
            slackConfigured={Boolean(workspace?.slackConfigured)}
            mailConfigured={Boolean(workspace?.mailConfigured)}
            bulkTemplateKind={bulkTemplateKind}
            checkedEligibleCount={checkedEligibleIds.length}
            unsentCount={unsentIdsForBulk.length}
            bulkTargetCount={bulkTargetIds.length}
            onTrackFilterChange={setTrackFilter}
            onStageFilterChange={setStageFilter}
            onQueryChange={setQuery}
            onToggleDrawer={(drawer) => setActiveDrawer((prev) => (prev === drawer ? null : drawer))}
            onSyncSlack={() =>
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
            onBulkTemplateChange={(nextKind) => {
              setBulkTemplateKind(nextKind);
              setSelectedIds(new Set());
            }}
            onSendBulkEmails={() =>
              void runAction(
                () =>
                  mutateOnboarding<{ sent: number; failed: number; skipped: number }>({
                    action: 'send-emails',
                    cohortId: cohort.id,
                    templateKind: bulkTemplateKind,
                    memberIds: bulkTargetIds,
                  }),
                (res) => `메일 발송 완료: 성공 ${res.sent}건, 실패 ${res.failed}건, 제외 ${res.skipped}건`,
              )
            }
          />

          {activeDrawer === 'sync' && (
            <AdmissionsOnboardingSyncPanel
              events={events}
              selectedEventId={selectedEventId}
              busy={busy}
              onSelectEvent={setSelectedEventId}
              onSync={() =>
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
            />
          )}

          {activeDrawer === 'slack-dm' && (
            <AdmissionsOnboardingSlackDmPanel cohortId={cohort.id} cohortOrdinal={cohort.ordinal} busy={busy} />
          )}

          {activeDrawer === 'settings' && workspace && (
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

          {activeDrawer === 'add-internal' && (
            <AddInternalApplicantPanel
              busy={busy}
              onImportCsv={async (rows) =>
                runAction(
                  () =>
                    mutateOnboarding<{ imported: number; updated: number; skipped: number }>({
                      action: 'import-internals',
                      cohortId: cohort.id,
                      rows,
                    }),
                  (res) =>
                    `내부 지원자 반영 완료: 신규 ${res.imported}명, 갱신 ${res.updated}명, 유지 ${res.skipped}명`,
                )
              }
              onAddSingle={async (input) =>
                runAction(
                  () => mutateOnboarding({ action: 'add-internal', cohortId: cohort.id, ...input }),
                  () => '내부 지원자를 추가했습니다.',
                )
              }
              onError={(message) => setFeedback({ kind: 'error', message })}
              onClose={() => setActiveDrawer(null)}
            />
          )}

          {editingInternal && (
            <EditInternalApplicantPanel
              member={editingInternal}
              busy={busy}
              onSave={async (input) =>
                runAction(
                  () => mutateOnboarding({ action: 'update-internal', cohortId: cohort.id, ...input }),
                  () => '내부 지원자 정보를 수정했습니다.',
                )
              }
              onClose={() => setEditingInternal(null)}
            />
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
                      <tbody>
                        {rows.map((member) => (
                          <AdmissionsOnboardingMemberRow
                            key={member.id}
                            member={member}
                            sectionStage={stage}
                            bulkTemplateKind={bulkTemplateKind}
                            selected={selectedIds.has(member.id)}
                            busy={busy}
                            mailConfigured={Boolean(workspace?.mailConfigured)}
                            actions={rowActions}
                          />
                        ))}
                      </tbody>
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
