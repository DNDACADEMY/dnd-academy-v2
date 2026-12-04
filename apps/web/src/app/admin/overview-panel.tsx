import Link from 'next/link';
import type { ReactNode } from 'react';

import { recruitmentDisplay } from '@/lib/cms/recruitment-display';
import type { SubmissionWaitingSummary } from '@/lib/cms/submissions';

import type { AdminOverviewData } from './admin-overview-data';
import { type AdminCohort, adminHref, type AdminHref } from './admin-route';
import { ApplicationCountChart } from './application-count-chart';
import { dailyApplicationPoints, summarizeApplicationCounts } from './application-count-summary';
import { RecruitmentAnalyticsPanel } from './recruitment-analytics-panel';
import { weeklyNoticeStatus } from './weekly-notice-status';
import { WeeklyNoticeStatusBadge } from './weekly-notice-status-badge';

import styles from './styles.module.scss';

const number = new Intl.NumberFormat('ko-KR');
const shortDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
const applicationLabels = { open: '접수 중', notify: '알림 신청', hidden: '숨김' } as const;

type Metric = { label: string; value: ReactNode; detail?: string; href: AdminHref; action: string };
type Task = { label: string; href: AdminHref };

function Metrics({ items }: { items: Metric[] }) {
  return (
    <dl className={styles.overviewMetrics} aria-label="핵심 지표">
      {items.map(({ label, value, detail, href, action }) => (
        <div className={styles.card} key={label}>
          <dt>{label}</dt>
          <dd className={styles.overviewValue}>{value}</dd>
          {detail && <dd className={styles.muted}>{detail}</dd>}
          <dd className={styles.overviewAction}>
            <Link href={href}>{action} →</Link>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function OverviewPanel({
  cohort,
  data,
  waiting,
}: {
  cohort?: AdminCohort;
  data: AdminOverviewData;
  waiting?: SubmissionWaitingSummary | null;
}) {
  const { admissions, content, today, now } = data;
  const cohortNumber = cohort?.ordinal;
  const countsHref = adminHref({ section: 'admissions', tab: 'counts', cohortNumber });
  const scheduleHref = adminHref(
    { section: 'cohorts', cohortNumber, tab: 'announcements', event: admissions?.nextEvent?.id },
    '#announcements',
  );
  const approvalsHref = adminHref({ section: 'submissions', cohortNumber, view: 'approvals' });
  const weekly = content?.weekly;
  const weeklyTone = weeklyNoticeStatus(weekly?.notice, now).tone;
  const noticeHref = adminHref({ section: 'weekly-notices', tab: 'weekly', cohortNumber, week: weekly?.week });
  const metrics: Metric[] = [];
  const tasks: Task[] = [];

  if (admissions) {
    const summary = summarizeApplicationCounts(admissions.counts);
    const breakdown = admissions.counts
      ? [
          ['디', admissions.counts.tracks.designer],
          ['백', admissions.counts.tracks.backend],
          ['프·모바일', admissions.counts.tracks.frontend],
        ].flatMap(([label, result]) => (typeof result === 'object' ? [`${label} ${number.format(result.count)}`] : []))
      : [];
    metrics.push({
      label: '지원 접수',
      value: summary.total === null ? '—' : `${number.format(summary.total)}건`,
      detail:
        admissions.counts === undefined
          ? '집계 조회 실패'
          : summary.total === null
            ? '저장된 집계 없음'
            : [summary.complete ? undefined : '확인된 접수', ...breakdown].filter(Boolean).join(' · '),
      href: countsHref,
      action: '접수 현황 보기',
    });
  } else if (content && cohort) {
    metrics.push({
      label: '공개 프로젝트',
      value: content.projects == null ? '—' : `${number.format(content.projects)}개`,
      detail: content.projects === undefined ? '공개 프로젝트 조회 실패' : `${cohortNumber}기 기준`,
      href: adminHref({ section: 'content', kind: 'project', cohortNumber }),
      action: '프로젝트 보기',
    });
  }
  if (waiting !== undefined) {
    metrics.push({
      label: '제출 승인 대기',
      value: waiting ? `${number.format(waiting.total)}건` : '—',
      detail: waiting
        ? `프로젝트 ${waiting.project} · 후기 ${waiting.review} · 운영진 ${waiting.organizer}`
        : '대기 건수 조회 실패',
      href: approvalsHref,
      action: '승인 대기 보기',
    });
    if (waiting && waiting.total > 0)
      tasks.push({ label: `제출 승인 대기 ${number.format(waiting.total)}건 검토`, href: approvalsHref });
  }
  if (admissions) {
    const nextEvent = admissions.nextEvent;
    metrics.push({
      label: '다음 합격 발표',
      value: nextEvent ? shortDate.format(new Date(nextEvent.starts_at)) : '—',
      detail: nextEvent
        ? `${nextEvent.name} · ${nextEvent.ready ? '공개 준비 완료' : '공개 준비 전'}`
        : nextEvent === undefined
          ? '발표 일정 조회 실패'
          : '예정된 발표 없음',
      href: scheduleHref,
      action: '발표 일정 보기',
    });
    if (nextEvent && !nextEvent.ready) tasks.push({ label: `${nextEvent.name} 공개 준비 확인`, href: scheduleHref });
  }
  if (content && cohort) {
    metrics.push({
      label: '이번 주 공지',
      value: weekly ? <WeeklyNoticeStatusBadge notice={weekly.notice} initialNow={now} /> : '—',
      detail: weekly
        ? `${weekly.week}주차`
        : weekly === undefined
          ? '공지 상태 조회 실패'
          : '오늘이 포함된 활동 주차 없음',
      href: noticeHref,
      action: '주차 공지 보기',
    });
    if (weekly && weeklyTone !== 'success' && weeklyTone !== 'info') {
      tasks.push({ label: `${weekly.week}주차 공지 확인`, href: noticeHref });
    }
  }
  if (content && !admissions) {
    const home = content.home;
    metrics.push({
      label: '홈 게시 상태',
      value: home?.published_id ? '게시 중' : home === undefined ? '—' : '미게시',
      detail: home
        ? home.draft_id === home.published_id
          ? '현재 게시본'
          : '게시 대기 중인 초안'
        : home === undefined
          ? '홈 게시 상태 조회 실패'
          : '홈 콘텐츠 미설정',
      href: adminHref({ section: 'home', cohortNumber }),
      action: '홈 편집 열기',
    });
  }
  if (admissions?.slackSummary?.enabled && admissions.slackSummary.send_at) {
    tasks.push({
      label: `Slack 일일 요약 ${String(admissions.slackSummary.send_at).slice(0, 5)} 설정`,
      href: adminHref({ section: 'weekly-notices', tab: 'recruitment-alerts', cohortNumber }),
    });
  }
  const recent = admissions?.daily ? dailyApplicationPoints(admissions.daily, today, 7) : [];
  const liveApplication = admissions?.live ? recruitmentDisplay(admissions.live, now).application : null;

  return (
    <section aria-labelledby="admin-overview-heading" className={styles.overview}>
      <header className={styles.pageHeading}>
        <div>
          <h1 id="admin-overview-heading">{cohort ? `${cohort.ordinal}기 운영 대시보드` : '운영 대시보드'}</h1>
          {!cohort && <p>등록된 기수가 없습니다.</p>}
          {admissions?.recruitment && (
            <p>
              모집 기간 {fullDate.format(new Date(admissions.recruitment.startsAt))} ~{' '}
              {fullDate.format(new Date(admissions.recruitment.endsAt))} (KST)
            </p>
          )}
          {liveApplication && <p>홈페이지 모집 버튼 · {applicationLabels[liveApplication]}</p>}
        </div>
        <Link className={styles.secondary} href={adminHref({ section: 'cohorts', cohortNumber })}>
          기수 일정 관리 →
        </Link>
      </header>
      {metrics.length > 0 && <Metrics items={metrics} />}
      <div className={styles.overviewDetails}>
        {admissions && cohort && (
          <section className={styles.card} aria-labelledby="recent-applications">
            <h2 id="recent-applications">최근 접수 추이</h2>
            {recent.some(({ row }) => row) ? (
              <ApplicationCountChart key={cohortNumber} points={recent} title="최근 일별 누적 접수" />
            ) : (
              <p className={styles.muted}>{admissions.daily ? '최근 7일간 저장된 집계 없음' : '접수 추이 조회 실패'}</p>
            )}
            <RecruitmentAnalyticsPanel key={cohortNumber} ordinal={cohort.ordinal} />
            <Link className={styles.inlineLink} href={countsHref}>
              상세 분석 보기 →
            </Link>
          </section>
        )}
        <section className={styles.card} aria-labelledby="admin-overview-tasks">
          <h2 id="admin-overview-tasks">지금 확인할 항목</h2>
          {tasks.length ? (
            <ul className={styles.overviewTasks}>
              {tasks.map(({ label, href }) => (
                <li key={label}>
                  <Link href={href}>{label} →</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>현재 확인할 항목이 없습니다.</p>
          )}
        </section>
      </div>
    </section>
  );
}
