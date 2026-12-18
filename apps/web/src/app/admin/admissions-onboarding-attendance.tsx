import { useMemo, useState } from 'react';

import {
  type OnboardingAttendanceSession,
  type OnboardingMemberItem,
  type OtStatus,
} from '@/lib/cms/onboarding-contract';

import { positionLabels } from './admissions-fields';

import styles from './styles.module.scss';

type TrackFilter = 'ALL' | 'APP' | 'BACKEND' | 'FRONTEND' | 'DESIGNER';
type AttendanceFilter = 'ALL' | 'PRESENT' | 'ABSENT';
type SheetMode = 'single' | 'matrix';

const otLabels: Record<OtStatus, string> = {
  PENDING: '미확인',
  ATTENDING: '참석 예정',
  LATE: '지각 예정',
  ABSENT: '불참 예정',
};

const emptyCheckedIn: Record<number, string> = {};

const weekdayKo = ['일', '월', '화', '수', '목', '금', '토'] as const;

function formatShortDate(isoDate: string) {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  const dow = weekdayKo[date.getUTCDay()] ?? '';
  return `${month}/${day}(${dow})`;
}

function formatCheckInTime(isoTimestamp: string) {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Seoul',
  });
}

function todayIsoKst() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
}

function matchesTrack(position: OnboardingMemberItem['position'], filter: TrackFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'APP') return position === 'ANDROID' || position === 'IOS';
  return position === filter;
}

export function AdmissionsOnboardingAttendance({
  cohortOrdinal,
  members,
  sessions,
  busy,
  onCreateSession,
  onDeleteSession,
  onToggleAttendance,
}: {
  cohortOrdinal: number;
  members: OnboardingMemberItem[];
  sessions: OnboardingAttendanceSession[];
  busy: boolean;
  onCreateSession: (sessionDate: string, title: string) => Promise<void>;
  onDeleteSession: (sessionId: number, label: string) => Promise<void>;
  onToggleAttendance: (sessionId: number, memberId: number, memberName: string, attended: boolean) => Promise<void>;
}) {
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sheetMode, setSheetMode] = useState<SheetMode>('single');
  const [trackFilter, setTrackFilter] = useState<TrackFilter>('ALL');
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('ALL');
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDate, setNewDate] = useState(todayIsoKst);
  const [newTitle, setNewTitle] = useState('');

  const confirmedMembers = useMemo(
    () =>
      members
        .filter((member) => member.stage === 'CONFIRMED')
        .sort((a, b) => a.position.localeCompare(b.position) || a.name.localeCompare(b.name, 'ko')),
    [members],
  );

  const activeSession = useMemo(() => {
    if (!sessions.length) return null;
    if (selectedSessionId !== null) {
      const found = sessions.find((session) => session.id === selectedSessionId);
      if (found) return found;
    }
    return sessions[0] ?? null;
  }, [sessions, selectedSessionId]);

  const activeCheckedIn = activeSession?.checkedIn ?? emptyCheckedIn;
  const totalConfirmed = confirmedMembers.length;
  const presentCount = useMemo(
    () => confirmedMembers.filter((member) => Boolean(activeCheckedIn[member.id])).length,
    [confirmedMembers, activeCheckedIn],
  );

  const trackStats = useMemo(() => {
    const tracks: { key: Exclude<TrackFilter, 'ALL'>; label: string }[] = [
      { key: 'APP', label: '앱' },
      { key: 'BACKEND', label: '백엔드' },
      { key: 'FRONTEND', label: '프론트엔드' },
      { key: 'DESIGNER', label: '디자인' },
    ];
    return tracks.map(({ key, label }) => {
      const list = confirmedMembers.filter((member) => matchesTrack(member.position, key));
      const present = list.filter((member) => Boolean(activeCheckedIn[member.id])).length;
      return { key, label, total: list.length, present };
    });
  }, [confirmedMembers, activeCheckedIn]);

  const trackFilteredMembers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return confirmedMembers.filter((member) => {
      if (!matchesTrack(member.position, trackFilter)) return false;
      if (query && !member.name.toLowerCase().includes(query) && !member.email.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });
  }, [confirmedMembers, trackFilter, search]);

  const scopedTotal = trackFilteredMembers.length;
  const scopedPresent = useMemo(
    () => trackFilteredMembers.filter((member) => Boolean(activeCheckedIn[member.id])).length,
    [trackFilteredMembers, activeCheckedIn],
  );

  const filteredMembers = useMemo(() => {
    if (sheetMode !== 'single' || !activeSession) return trackFilteredMembers;
    return trackFilteredMembers.filter((member) => {
      const isPresent = Boolean(activeCheckedIn[member.id]);
      if (attendanceFilter === 'PRESENT' && !isPresent) return false;
      if (attendanceFilter === 'ABSENT' && isPresent) return false;
      return true;
    });
  }, [trackFilteredMembers, sheetMode, activeSession, activeCheckedIn, attendanceFilter]);

  return (
    <div className={styles.onboardingWrap}>
      <section className={styles.card} aria-label="출석부 회차 관리">
        <div className={styles.onboardingActionRow}>
          <div className={styles.onboardingFilterGroup}>
            {sessions.map((session) => {
              const count = confirmedMembers.filter((member) => Boolean(session.checkedIn[member.id])).length;
              const active = sheetMode === 'single' && activeSession?.id === session.id;
              return (
                <button
                  key={session.id}
                  type="button"
                  className={styles.onboardingChip}
                  data-active={active ? 'true' : undefined}
                  onClick={() => {
                    setSelectedSessionId(session.id);
                    setSheetMode('single');
                  }}
                >
                  {formatShortDate(session.sessionDate)} {session.title} ({count}/{totalConfirmed})
                </button>
              );
            })}
            {sessions.length > 0 && (
              <button
                type="button"
                className={styles.onboardingChip}
                data-active={sheetMode === 'matrix' ? 'true' : undefined}
                onClick={() => setSheetMode((prev) => (prev === 'matrix' ? 'single' : 'matrix'))}
              >
                전체 날짜 한눈에
              </button>
            )}
          </div>

          <div className={styles.buttons}>
            <button type="button" className={styles.primary} disabled={busy} onClick={() => setShowAddForm((v) => !v)}>
              {showAddForm ? '날짜 추가 닫기' : '+ 날짜 추가'}
            </button>
            {sheetMode === 'single' && activeSession && (
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => {
                  const label = `${formatShortDate(activeSession.sessionDate)} ${activeSession.title}`;
                  if (!window.confirm(`"${label}" 출석부 회차와 체크 기록을 삭제할까요?`)) return;
                  void onDeleteSession(activeSession.id, label);
                }}
              >
                현재 회차 삭제
              </button>
            )}
          </div>
        </div>

        {showAddForm && (
          <form
            className={styles.attendanceCreateForm}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!newDate || !newTitle.trim()) return;
              await onCreateSession(newDate, newTitle.trim());
              setNewTitle('');
              setShowAddForm(false);
            }}
          >
            <label>
              날짜
              <input
                type="date"
                aria-label="출석부 날짜"
                value={newDate}
                disabled={busy}
                onChange={(event) => setNewDate(event.target.value)}
                required
              />
            </label>
            <label>
              일정 이름
              <input
                type="text"
                aria-label="출석부 일정 이름"
                value={newTitle}
                disabled={busy}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder={`예: ${cohortOrdinal}기 OT, 1차 정기모임, 최종 발표`}
                maxLength={80}
                required
              />
            </label>
            <button type="submit" className={styles.primary} disabled={busy || !newDate || !newTitle.trim()}>
              회차 추가
            </button>
          </form>
        )}

        {activeSession && sheetMode === 'single' && (
          <div className={styles.attendanceSummaryBar}>
            <div className={styles.attendanceSummaryMain}>
              <strong>
                {formatShortDate(activeSession.sessionDate)} {activeSession.title}
              </strong>
              <span className={styles.attendanceRate}>
                실출석 <strong>{presentCount}</strong> / {totalConfirmed}명 (
                {totalConfirmed ? Math.round((presentCount / totalConfirmed) * 100) : 0}%)
              </span>
              <div className={styles.attendanceProgressTrack} aria-hidden="true">
                <div
                  className={styles.attendanceProgressFill}
                  style={{ width: `${totalConfirmed ? Math.round((presentCount / totalConfirmed) * 100) : 0}%` }}
                />
              </div>
            </div>
            <div className={styles.attendanceTrackStats}>
              {trackStats.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={styles.onboardingChip}
                  data-active={trackFilter === item.key ? 'true' : undefined}
                  onClick={() => setTrackFilter((prev) => (prev === item.key ? 'ALL' : item.key))}
                >
                  {item.label} {item.present}/{item.total}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {!sessions.length ? (
        <section className={styles.card}>
          <div className={styles.cardHeading}>
            <h2>아직 등록된 출석부 날짜가 없습니다</h2>
            <p>
              상단 <strong>+ 날짜 추가</strong> 버튼으로 OT·정기모임 날짜를 추가하면 기존 지원서 OT 응답과 실참석 여부를
              함께 관리할 수 있습니다.
            </p>
          </div>
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.primary}
              disabled={busy}
              onClick={() => void onCreateSession(todayIsoKst(), `${cohortOrdinal}기 OT`)}
            >
              오늘 날짜로 {cohortOrdinal}기 OT 출석부 만들기
            </button>
          </div>
        </section>
      ) : (
        <section className={styles.card} aria-label="출석부 명단">
          <div className={styles.onboardingActionRow}>
            <div className={styles.onboardingFilterGroup}>
              {sheetMode === 'single' && (
                <>
                  {(
                    [
                      ['ALL', `전체 ${scopedTotal}`],
                      ['ABSENT', `미출석 ${scopedTotal - scopedPresent}`],
                      ['PRESENT', `출석 완료 ${scopedPresent}`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={styles.onboardingChip}
                      data-active={attendanceFilter === key ? 'true' : undefined}
                      onClick={() => setAttendanceFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </>
              )}
              <select
                aria-label="출석부 직군 필터"
                value={trackFilter}
                onChange={(event) => setTrackFilter(event.target.value as TrackFilter)}
              >
                <option value="ALL">전체 직군</option>
                <option value="APP">앱 (Android · iOS)</option>
                <option value="BACKEND">백엔드</option>
                <option value="FRONTEND">프론트엔드</option>
                <option value="DESIGNER">디자인</option>
              </select>
            </div>
            <input
              type="search"
              aria-label="출석부 이름 또는 이메일 검색"
              className={styles.onboardingSearch}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="이름 또는 이메일 검색"
            />
          </div>

          {sheetMode === 'single' && activeSession && (
            <div className={styles.attendanceMobileList} aria-label="모바일 출석부 목록">
              {filteredMembers.length ? (
                filteredMembers.map((member) => {
                  const checkedAt = activeCheckedIn[member.id];
                  const attended = Boolean(checkedAt);
                  return (
                    <div key={member.id} className={styles.attendanceMobileCard}>
                      <div className={styles.attendanceMobileTop}>
                        <div className={styles.onboardingNameCell}>
                          <div className={styles.onboardingNameLine}>
                            <strong>{member.name}</strong>
                            <span
                              className={styles.onboardingBadge}
                              data-tone={member.entrySource === 'INTERNAL' ? 'info' : 'neutral'}
                            >
                              {member.entrySource === 'INTERNAL'
                                ? '내부'
                                : member.entrySource === 'WAITLIST_PROMOTED'
                                  ? '추합'
                                  : '최초 합격'}
                            </span>
                            <span className={styles.onboardingBadge}>{positionLabels[member.position]}</span>
                          </div>
                          <span className={styles.onboardingEmail}>{member.email}</span>
                        </div>
                        <span
                          className={styles.onboardingBadge}
                          data-tone={
                            member.otStatus === 'ATTENDING'
                              ? 'success'
                              : member.otStatus === 'ABSENT'
                                ? 'danger'
                                : member.otStatus === 'LATE'
                                  ? 'warning'
                                  : 'neutral'
                          }
                        >
                          OT {otLabels[member.otStatus]}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-pressed={attended}
                        disabled={busy}
                        className={`${styles.attendanceToggleBtn} ${styles.attendanceMobileBtn}`}
                        data-attended={attended ? 'true' : 'false'}
                        onClick={() => void onToggleAttendance(activeSession.id, member.id, member.name, !attended)}
                      >
                        {attended ? `✓ 출석 완료 · ${formatCheckInTime(checkedAt)}` : '미출석 · 탭해서 출석 처리'}
                      </button>
                    </div>
                  );
                })
              ) : (
                <p className={styles.empty}>조건에 해당하는 인원이 없습니다.</p>
              )}
            </div>
          )}

          <div
            className={`${styles.onboardingTableWrap} ${sheetMode === 'single' ? styles.attendanceDesktopTable : ''}`}
          >
            {sheetMode === 'single' && activeSession ? (
              <table className={styles.onboardingTable}>
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>구분</th>
                    <th>직군</th>
                    <th>지원서 OT</th>
                    <th>
                      실출석 ({formatShortDate(activeSession.sessionDate)} {activeSession.title})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.length ? (
                    filteredMembers.map((member) => {
                      const checkedAt = activeCheckedIn[member.id];
                      const attended = Boolean(checkedAt);
                      return (
                        <tr key={member.id}>
                          <td>
                            <div className={styles.onboardingNameCell}>
                              <strong>{member.name}</strong>
                              <span className={styles.onboardingEmail}>{member.email}</span>
                            </div>
                          </td>
                          <td>
                            <span
                              className={styles.onboardingBadge}
                              data-tone={member.entrySource === 'INTERNAL' ? 'info' : 'neutral'}
                            >
                              {member.entrySource === 'INTERNAL'
                                ? '내부'
                                : member.entrySource === 'WAITLIST_PROMOTED'
                                  ? '추합'
                                  : '최초 합격'}
                            </span>
                          </td>
                          <td>{positionLabels[member.position]}</td>
                          <td>
                            <span
                              className={styles.onboardingBadge}
                              data-tone={
                                member.otStatus === 'ATTENDING'
                                  ? 'success'
                                  : member.otStatus === 'ABSENT'
                                    ? 'danger'
                                    : member.otStatus === 'LATE'
                                      ? 'warning'
                                      : 'neutral'
                              }
                            >
                              {otLabels[member.otStatus]}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              aria-pressed={attended}
                              disabled={busy}
                              className={styles.attendanceToggleBtn}
                              data-attended={attended ? 'true' : 'false'}
                              onClick={() =>
                                void onToggleAttendance(activeSession.id, member.id, member.name, !attended)
                              }
                            >
                              {attended ? `✓ 출석 완료 · ${formatCheckInTime(checkedAt)}` : '미출석 (클릭해 출석)'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={5} className={styles.muted}>
                        조건에 해당하는 인원이 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              <table className={styles.onboardingTable}>
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>구분</th>
                    <th>직군</th>
                    <th>지원서 OT</th>
                    {sessions.map((session) => (
                      <th key={session.id}>
                        {formatShortDate(session.sessionDate)}
                        <br />
                        <span className={styles.muted}>{session.title}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.length ? (
                    filteredMembers.map((member) => (
                      <tr key={member.id}>
                        <td>
                          <div className={styles.onboardingNameCell}>
                            <strong>{member.name}</strong>
                            <span className={styles.muted}>{member.email}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={styles.onboardingBadge}
                            data-tone={member.entrySource === 'INTERNAL' ? 'info' : 'neutral'}
                          >
                            {member.entrySource === 'INTERNAL'
                              ? '내부'
                              : member.entrySource === 'WAITLIST_PROMOTED'
                                ? '추합'
                                : '최초 합격'}
                          </span>
                        </td>
                        <td>{positionLabels[member.position]}</td>
                        <td>
                          <span
                            className={styles.onboardingBadge}
                            data-tone={
                              member.otStatus === 'ATTENDING'
                                ? 'success'
                                : member.otStatus === 'ABSENT'
                                  ? 'danger'
                                  : 'neutral'
                            }
                          >
                            {otLabels[member.otStatus]}
                          </span>
                        </td>
                        {sessions.map((session) => {
                          const checkedAt = session.checkedIn[member.id];
                          const attended = Boolean(checkedAt);
                          return (
                            <td key={session.id}>
                              <button
                                type="button"
                                aria-label={`${member.name} ${session.sessionDate} ${session.title} 출석`}
                                aria-pressed={attended}
                                disabled={busy}
                                className={styles.attendanceMatrixBtn}
                                data-attended={attended ? 'true' : 'false'}
                                onClick={() => void onToggleAttendance(session.id, member.id, member.name, !attended)}
                              >
                                {attended ? `O (${formatCheckInTime(checkedAt)})` : '-'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4 + sessions.length} className={styles.muted}>
                        조건에 해당하는 인원이 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
