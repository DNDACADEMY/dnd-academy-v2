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
import { AdmissionsOnboardingSettings } from './admissions-onboarding-settings';

import styles from './styles.module.scss';

type TrackFilter = 'ALL' | 'DEV' | 'APP' | 'BACKEND' | 'FRONTEND' | 'DESIGNER';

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

function sourceBadge(member: OnboardingMemberItem) {
  if (member.entrySource === 'INTERNAL') return '내부 지원';
  if (member.entrySource === 'WAITLIST_PROMOTED') {
    return member.waitlistRank ? `예비 ${member.waitlistRank} 추합` : '예비 추합';
  }
  if (member.entrySource === 'WAITLIST') {
    return member.waitlistRank ? `예비 ${member.waitlistRank}` : '예비';
  }
  return '최초 합격';
}

function memberEmailLog(member: OnboardingMemberItem) {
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
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [trackFilter, setTrackFilter] = useState<TrackFilter>('ALL');
  const [selectedEventId, setSelectedEventId] = useState<number>(
    events.find(({ is_current }) => is_current)?.id ?? events[0]?.id ?? 0,
  );
  const [showSettings, setShowSettings] = useState(false);
  const [showAddInternal, setShowAddInternal] = useState(false);
  const [bulkTemplateKind, setBulkTemplateKind] = useState<EmailTemplateKind>('INITIAL_PASS');
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});

  const refreshWorkspace = useCallback(async () => {
    if (!cohort) return;
    const data = await readOnboarding(cohort.id);
    setWorkspace(data);
    setMemoDrafts({});
  }, [cohort]);

  useEffect(() => {
    if (!cohort) return;
    const controller = new AbortController();
    readOnboarding(cohort.id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setWorkspace(data);
        setMemoDrafts({});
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

  const filteredMembers = useMemo(
    () => (workspace?.members ?? []).filter((member) => matchesTrack(member.position, trackFilter)),
    [workspace, trackFilter],
  );
  const confirmedMembers = useMemo(
    () => filteredMembers.filter((member) => member.stage === 'CONFIRMED'),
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
        if (member.stage !== 'CONFIRMED') return false;
        if (member.entrySource !== bulkTemplateKind) return false;
        const log = bulkTemplateKind === 'INITIAL_PASS' ? member.initialPassEmail : member.waitlistPromotedEmail;
        return log?.status !== 'SENT';
      })
      .map((member) => member.id);
  }, [workspace, bulkTemplateKind]);

  if (!cohort) {
    return <p className={styles.empty}>기수를 먼저 등록해 주세요.</p>;
  }

  function renderMemberRow(member: OnboardingMemberItem) {
    const emailInfo = memberEmailLog(member);
    const memoValue = memoDrafts[member.id] ?? member.memo;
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
        <td>
          <strong>{member.name}</strong>
          <div className={styles.muted}>{member.email}</div>
        </td>
        <td>{positionLabels[member.position]}</td>
        <td>
          <span className={styles.pill}>{sourceBadge(member)}</span>
        </td>
        <td>
          <select
            aria-label={`${member.name} 슬랙 상태`}
            value={member.slackStatus}
            disabled={busy}
            onChange={(event) =>
              void runAction(
                () =>
                  mutateOnboarding({
                    action: 'update-member',
                    cohortId: cohort!.id,
                    memberId: member.id,
                    slackStatus: event.target.value as SlackStatus,
                    slackManualOverride: true,
                  }),
                () => `${member.name} 슬랙 상태를 변경했습니다.`,
              )
            }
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
              className={styles.secondary}
              disabled={busy}
              onClick={() =>
                void runAction(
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
        </td>
        <td>
          <select
            aria-label={`${member.name} OT 참석`}
            value={member.otStatus}
            disabled={busy}
            onChange={(event) =>
              void runAction(
                () =>
                  mutateOnboarding({
                    action: 'update-member',
                    cohortId: cohort!.id,
                    memberId: member.id,
                    otStatus: event.target.value as OtStatus,
                  }),
                () => `${member.name} OT 참석 여부를 저장했습니다.`,
              )
            }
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
            <span className={styles.muted}>발송 제외</span>
          ) : emailInfo ? (
            <div className={styles.buttons}>
              <span className={styles.muted}>
                {emailInfo.log?.status === 'SENT'
                  ? '발송 완료'
                  : emailInfo.log?.status === 'FAILED'
                    ? '발송 실패'
                    : '미발송'}
              </span>
              {member.stage === 'CONFIRMED' && (
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy || !workspace?.mailConfigured}
                  onClick={() => {
                    const resend = emailInfo.log?.status === 'SENT';
                    if (
                      !window.confirm(
                        `${member.name}(${member.email})님께 ${resend ? '재발송' : '안내 메일 발송'}할까요?`,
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
                  {emailInfo.log?.status === 'SENT' ? '재발송' : '메일 발송'}
                </button>
              )}
            </div>
          ) : (
            <span className={styles.muted}>-</span>
          )}
        </td>
        <td>
          <input
            aria-label={`${member.name} 비고`}
            value={memoValue}
            disabled={busy}
            onChange={(event) => setMemoDrafts((prev) => ({ ...prev, [member.id]: event.target.value }))}
            onBlur={() => {
              if (memoValue === member.memo) return;
              void runAction(
                () =>
                  mutateOnboarding({
                    action: 'update-member',
                    cohortId: cohort!.id,
                    memberId: member.id,
                    memo: memoValue,
                  }),
                () => `${member.name} 비고를 저장했습니다.`,
              );
            }}
            placeholder="비고 입력"
          />
        </td>
        <td>
          <div className={styles.buttons}>
            {member.stage === 'WAITLIST' && (
              <button
                type="button"
                className={styles.primary}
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
                className={styles.secondary}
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
                className={styles.secondary}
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
                className={styles.secondary}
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
            {canDelete && (
              <button
                type="button"
                className={styles.secondary}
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

  return (
    <div className={styles.fields}>
      {feedback && (
        <p
          className={feedback.kind === 'error' ? styles.error : styles.status}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}

      {workspace && (
        <section className={styles.card} aria-label="온보딩 요약">
          <div className={styles.cardHeading}>
            <h2>{cohort.ordinal}기 합류 · 예비 현황</h2>
            <p>
              확정 {workspace.summary.confirmed}명 · 예비 {workspace.summary.waitlist}명 · 포기{' '}
              {workspace.summary.withdrawn}명 · 메일 미발송 {workspace.summary.emailUnsent}명 · 슬랙 미입장{' '}
              {workspace.summary.slackPending}명 · 비활성화 필요 {workspace.summary.slackDeactivateNeeded}명
            </p>
          </div>
          <div className={styles.grid}>
            <div>
              <strong>APP</strong>: 확정 {workspace.summary.byTrack.APP.confirmed} / 예비{' '}
              {workspace.summary.byTrack.APP.waitlist} / 포기 {workspace.summary.byTrack.APP.withdrawn}
            </div>
            <div>
              <strong>백엔드</strong>: 확정 {workspace.summary.byTrack.BACKEND.confirmed} / 예비{' '}
              {workspace.summary.byTrack.BACKEND.waitlist} / 포기 {workspace.summary.byTrack.BACKEND.withdrawn}
            </div>
            <div>
              <strong>프론트엔드</strong>: 확정 {workspace.summary.byTrack.FRONTEND.confirmed} / 예비{' '}
              {workspace.summary.byTrack.FRONTEND.waitlist} / 포기 {workspace.summary.byTrack.FRONTEND.withdrawn}
            </div>
            <div>
              <strong>디자인</strong>: 확정 {workspace.summary.byTrack.DESIGNER.confirmed} / 예비{' '}
              {workspace.summary.byTrack.DESIGNER.waitlist} / 포기 {workspace.summary.byTrack.DESIGNER.withdrawn}
            </div>
          </div>
        </section>
      )}

      <section className={styles.card} aria-label="온보딩 도구">
        <div className={styles.buttons}>
          <label>
            불러올 발표 이벤트{' '}
            <select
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
          </label>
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
            발표 결과에서 불러오기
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
          <button type="button" className={styles.secondary} onClick={() => setShowSettings((prev) => !prev)}>
            {showSettings ? '메일 · 슬랙 설정 닫기' : '메일 · 슬랙 설정'}
          </button>
          <button type="button" className={styles.secondary} onClick={() => setShowAddInternal((prev) => !prev)}>
            {showAddInternal ? '내부 지원자 추가 닫기' : '+ 내부 지원자 추가'}
          </button>
        </div>

        <div className={styles.buttons}>
          <label>
            직군 필터{' '}
            <select value={trackFilter} onChange={(event) => setTrackFilter(event.target.value as TrackFilter)}>
              <option value="ALL">전체</option>
              <option value="DEV">개발 (전체)</option>
              <option value="APP">APP (Android/iOS)</option>
              <option value="BACKEND">백엔드</option>
              <option value="FRONTEND">프론트엔드</option>
              <option value="DESIGNER">디자인</option>
            </select>
          </label>
          <label>
            일괄 발송 템플릿{' '}
            <select
              value={bulkTemplateKind}
              onChange={(event) => setBulkTemplateKind(event.target.value as EmailTemplateKind)}
            >
              <option value="INITIAL_PASS">최초 합격 안내</option>
              <option value="WAITLIST_PROMOTED">예비 추합 안내</option>
            </select>
          </label>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || !workspace?.mailConfigured || !unsentIdsForBulk.length}
            onClick={() => {
              if (
                !window.confirm(
                  `미발송 ${bulkTemplateKind === 'INITIAL_PASS' ? '최초 합격' : '예비 추합'} 대상자 ${unsentIdsForBulk.length}명에게 메일을 발송할까요?`,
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
                    memberIds: unsentIdsForBulk,
                  }),
                (res) => `메일 발송 완료: 성공 ${res.sent}건, 실패 ${res.failed}건, 제외 ${res.skipped}건`,
              );
            }}
          >
            미발송 메일 일괄 발송 ({unsentIdsForBulk.length}명)
          </button>
        </div>
      </section>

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
            <h2>내부 지원자 추가</h2>
            <p>내부 지원자는 확정 합류자로 등록되며 자동 합격 메일 발송 대상에서는 제외됩니다.</p>
          </div>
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

      {!workspace && !feedback ? (
        <p className={styles.empty}>온보딩 현황을 불러오는 중입니다...</p>
      ) : (
        <>
          {[
            { title: `확정 합류자 (${confirmedMembers.length}명)`, rows: confirmedMembers },
            { title: `예비자 (${waitlistMembers.length}명)`, rows: waitlistMembers },
            { title: `포기자 (${withdrawnMembers.length}명)`, rows: withdrawnMembers },
          ].map(({ title, rows }) => (
            <section key={title} className={styles.card}>
              <div className={styles.cardHeading}>
                <h2>{title}</h2>
              </div>
              {rows.length ? (
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>이름 / 이메일</th>
                        <th>직군</th>
                        <th>상태</th>
                        <th>슬랙</th>
                        <th>OT 참석</th>
                        <th>메일</th>
                        <th>비고</th>
                        <th>조작</th>
                      </tr>
                    </thead>
                    <tbody>{rows.map(renderMemberRow)}</tbody>
                  </table>
                </div>
              ) : (
                <p className={styles.empty}>해당 인원이 없습니다.</p>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
