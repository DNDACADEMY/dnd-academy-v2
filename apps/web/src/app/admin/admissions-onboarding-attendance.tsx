import { useDeferredValue, useMemo, useState } from 'react';

import type { OnboardingAttendanceSession, OnboardingMemberItem } from '@/lib/cms/onboarding-contract';

import {
  AttendanceMatrixTable,
  AttendanceMobileList,
  AttendanceSingleTable,
  formatShortDate,
  todayIsoKst,
} from './admissions-onboarding-attendance-views';
import { matchesTrack, type TrackFilter } from './admissions-onboarding-shared';

import styles from './styles.module.scss';

type AttendanceTrackFilter = Exclude<TrackFilter, 'DEV'>;
type AttendanceFilter = 'ALL' | 'PRESENT' | 'ABSENT';
type SheetMode = 'single' | 'matrix';

const emptyCheckedIn: Record<number, string> = {};
const trackEntries: readonly { key: Exclude<AttendanceTrackFilter, 'ALL'>; label: string }[] = [
  { key: 'APP', label: '앱' },
  { key: 'BACKEND', label: '백엔드' },
  { key: 'FRONTEND', label: '프론트엔드' },
  { key: 'DESIGNER', label: '디자인' },
];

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
  const [trackFilter, setTrackFilter] = useState<AttendanceTrackFilter>('ALL');
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('ALL');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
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

  const sessionPresentCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const session of sessions) {
      let present = 0;
      for (const member of confirmedMembers) {
        if (session.checkedIn[member.id]) present += 1;
      }
      counts.set(session.id, present);
    }
    return counts;
  }, [sessions, confirmedMembers]);

  const { presentCount, trackStats } = useMemo(() => {
    const buckets: Record<Exclude<AttendanceTrackFilter, 'ALL'>, { total: number; present: number }> = {
      APP: { total: 0, present: 0 },
      BACKEND: { total: 0, present: 0 },
      FRONTEND: { total: 0, present: 0 },
      DESIGNER: { total: 0, present: 0 },
    };
    let present = 0;
    for (const member of confirmedMembers) {
      const attended = Boolean(activeCheckedIn[member.id]);
      if (attended) present += 1;
      const key: Exclude<AttendanceTrackFilter, 'ALL'> =
        member.position === 'ANDROID' || member.position === 'IOS' ? 'APP' : member.position;
      buckets[key].total += 1;
      if (attended) buckets[key].present += 1;
    }
    return {
      presentCount: present,
      trackStats: trackEntries.map(({ key, label }) => ({ key, label, ...buckets[key] })),
    };
  }, [confirmedMembers, activeCheckedIn]);

  const trackFilteredMembers = useMemo(() => {
    const query = deferredSearch.trim().toLowerCase();
    return confirmedMembers.filter((member) => {
      if (!matchesTrack(member.position, trackFilter)) return false;
      if (query && !member.name.toLowerCase().includes(query) && !member.email.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });
  }, [confirmedMembers, trackFilter, deferredSearch]);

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

  const attendanceRate = totalConfirmed ? Math.round((presentCount / totalConfirmed) * 100) : 0;

  return (
    <div className={styles.onboardingWrap}>
      <section className={styles.card} aria-label="출석부 회차 관리">
        <div className={styles.onboardingActionRow}>
          <div className={styles.onboardingFilterGroup}>
            {sessions.map((session) => {
              const count = sessionPresentCounts.get(session.id) ?? 0;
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
                실출석 <strong>{presentCount}</strong> / {totalConfirmed}명 ({attendanceRate}%)
              </span>
              <div className={styles.attendanceProgressTrack} aria-hidden="true">
                <div className={styles.attendanceProgressFill} style={{ width: `${attendanceRate}%` }} />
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
                onChange={(event) => setTrackFilter(event.target.value as AttendanceTrackFilter)}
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
            <AttendanceMobileList
              session={activeSession}
              members={filteredMembers}
              busy={busy}
              onToggleAttendance={onToggleAttendance}
            />
          )}

          <div
            className={`${styles.onboardingTableWrap} ${sheetMode === 'single' ? styles.attendanceDesktopTable : ''}`}
          >
            {sheetMode === 'single' && activeSession ? (
              <AttendanceSingleTable
                session={activeSession}
                members={filteredMembers}
                busy={busy}
                onToggleAttendance={onToggleAttendance}
              />
            ) : (
              <AttendanceMatrixTable
                sessions={sessions}
                members={filteredMembers}
                busy={busy}
                onToggleAttendance={onToggleAttendance}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
