import { memo } from 'react';

import type { OnboardingAttendanceSession, OnboardingMemberItem } from '@/lib/cms/onboarding-contract';

import { positionLabels } from './admissions-fields';
import { attendanceSourceBadge, otSurveyLabels, otTones } from './admissions-onboarding-shared';

import styles from './styles.module.scss';

const weekdayKo = ['일', '월', '화', '수', '목', '금', '토'] as const;
const checkInTimeFormatter = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Seoul',
});
const todayKstFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });

export function formatShortDate(isoDate: string) {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  const dow = weekdayKo[date.getUTCDay()] ?? '';
  return `${month}/${day}(${dow})`;
}

export function formatCheckInTime(isoTimestamp: string) {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';
  return checkInTimeFormatter.format(date);
}

export function todayIsoKst() {
  return todayKstFormatter.format(new Date());
}

type ToggleAttendanceHandler = (
  sessionId: number,
  memberId: number,
  memberName: string,
  attended: boolean,
) => Promise<void>;

export const AttendanceMobileList = memo(function AttendanceMobileList({
  session,
  members,
  busy,
  onToggleAttendance,
}: {
  session: OnboardingAttendanceSession;
  members: OnboardingMemberItem[];
  busy: boolean;
  onToggleAttendance: ToggleAttendanceHandler;
}) {
  return (
    <div className={styles.attendanceMobileList} aria-label="모바일 출석부 목록">
      {members.length ? (
        members.map((member) => {
          const checkedAt = session.checkedIn[member.id];
          const attended = Boolean(checkedAt);
          const source = attendanceSourceBadge(member);
          return (
            <div key={member.id} className={styles.attendanceMobileCard}>
              <div className={styles.attendanceMobileTop}>
                <div className={styles.onboardingNameCell}>
                  <div className={styles.onboardingNameLine}>
                    <strong>{member.name}</strong>
                    <span className={styles.onboardingBadge} data-tone={source.tone}>
                      {source.label}
                    </span>
                    <span className={styles.onboardingBadge}>{positionLabels[member.position]}</span>
                  </div>
                  <span className={styles.onboardingEmail}>{member.email}</span>
                </div>
                <span className={styles.onboardingBadge} data-tone={otTones[member.otStatus]}>
                  OT {otSurveyLabels[member.otStatus]}
                </span>
              </div>
              <button
                type="button"
                aria-pressed={attended}
                disabled={busy}
                className={`${styles.attendanceToggleBtn} ${styles.attendanceMobileBtn}`}
                data-attended={attended ? 'true' : 'false'}
                onClick={() => void onToggleAttendance(session.id, member.id, member.name, !attended)}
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
  );
});

export const AttendanceSingleTable = memo(function AttendanceSingleTable({
  session,
  members,
  busy,
  onToggleAttendance,
}: {
  session: OnboardingAttendanceSession;
  members: OnboardingMemberItem[];
  busy: boolean;
  onToggleAttendance: ToggleAttendanceHandler;
}) {
  return (
    <table className={styles.onboardingTable}>
      <thead>
        <tr>
          <th>이름</th>
          <th>구분</th>
          <th>직군</th>
          <th>지원서 OT</th>
          <th>
            실출석 ({formatShortDate(session.sessionDate)} {session.title})
          </th>
        </tr>
      </thead>
      <tbody>
        {members.length ? (
          members.map((member) => {
            const checkedAt = session.checkedIn[member.id];
            const attended = Boolean(checkedAt);
            const source = attendanceSourceBadge(member);
            return (
              <tr key={member.id}>
                <td>
                  <div className={styles.onboardingNameCell}>
                    <strong>{member.name}</strong>
                    <span className={styles.onboardingEmail}>{member.email}</span>
                  </div>
                </td>
                <td>
                  <span className={styles.onboardingBadge} data-tone={source.tone}>
                    {source.label}
                  </span>
                </td>
                <td>{positionLabels[member.position]}</td>
                <td>
                  <span className={styles.onboardingBadge} data-tone={otTones[member.otStatus]}>
                    {otSurveyLabels[member.otStatus]}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    aria-pressed={attended}
                    disabled={busy}
                    className={styles.attendanceToggleBtn}
                    data-attended={attended ? 'true' : 'false'}
                    onClick={() => void onToggleAttendance(session.id, member.id, member.name, !attended)}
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
  );
});

export const AttendanceMatrixTable = memo(function AttendanceMatrixTable({
  sessions,
  members,
  busy,
  onToggleAttendance,
}: {
  sessions: OnboardingAttendanceSession[];
  members: OnboardingMemberItem[];
  busy: boolean;
  onToggleAttendance: ToggleAttendanceHandler;
}) {
  return (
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
        {members.length ? (
          members.map((member) => {
            const source = attendanceSourceBadge(member);
            return (
              <tr key={member.id}>
                <td>
                  <div className={styles.onboardingNameCell}>
                    <strong>{member.name}</strong>
                    <span className={styles.onboardingEmail}>{member.email}</span>
                  </div>
                </td>
                <td>
                  <span className={styles.onboardingBadge} data-tone={source.tone}>
                    {source.label}
                  </span>
                </td>
                <td>{positionLabels[member.position]}</td>
                <td>
                  <span className={styles.onboardingBadge} data-tone={otTones[member.otStatus]}>
                    {otSurveyLabels[member.otStatus]}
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
            );
          })
        ) : (
          <tr>
            <td colSpan={4 + sessions.length} className={styles.muted}>
              조건에 해당하는 인원이 없습니다.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
});
