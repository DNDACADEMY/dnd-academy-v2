import Link from 'next/link';

import { adminHref, type adminRoute } from './admin-route';
import RegularMeetingsPanel from './regular-meetings-panel';
import { SlackAdmissionsPanel } from './slack-admissions-panel';
import StandaloneNoticesPanel from './standalone-notices-panel';
import WeeklyNoticesPanel from './weekly-notices-panel';

import styles from './styles.module.scss';

type SlackTab = Extract<ReturnType<typeof adminRoute>, { section: 'weekly-notices' }>['tab'];

export default function AdminSlackWorkspace({
  tab,
  cohortId,
  cohortNumber,
  week,
  hasAdmissions,
  hasContent,
}: {
  tab: SlackTab;
  cohortId?: number;
  cohortNumber?: number;
  week?: number;
  hasAdmissions: boolean;
  hasContent: boolean;
}) {
  const showWeeklyNotices = tab === 'weekly';
  const showStandaloneNotices = tab === 'standalone';
  return (
    <section className={styles.fields} aria-labelledby="admin-slack-heading">
      <h1 id="admin-slack-heading">Slack 공지 · 알림</h1>
      {hasContent && (
        <nav className={`${styles.tabs} ${styles.slackTabs}`} aria-label="Slack 공지 · 알림">
          <Link
            href={adminHref({ section: 'weekly-notices', tab: 'weekly', cohortNumber })}
            aria-current={showWeeklyNotices ? 'page' : undefined}
          >
            주차 공지 발송
          </Link>
          <Link
            href={adminHref({ section: 'weekly-notices', tab: 'standalone', cohortNumber })}
            aria-current={showStandaloneNotices ? 'page' : undefined}
          >
            별도 공지 발송
          </Link>
          <Link
            href={adminHref({ section: 'weekly-notices', tab: 'regular-meetings', cohortNumber })}
            aria-current={tab === 'regular-meetings' ? 'page' : undefined}
          >
            정기회의 자동 공지
          </Link>
          {hasAdmissions && (
            <Link
              href={adminHref({ section: 'weekly-notices', tab: 'recruitment-alerts', cohortNumber })}
              aria-current={tab === 'recruitment-alerts' ? 'page' : undefined}
            >
              모집 요약 자동 알림
            </Link>
          )}
        </nav>
      )}
      {showWeeklyNotices ? (
        <WeeklyNoticesPanel key={`${cohortId}:${week}`} cohortId={cohortId} initialWeek={week} />
      ) : showStandaloneNotices ? (
        <StandaloneNoticesPanel key={cohortId} cohortId={cohortId} />
      ) : tab === 'regular-meetings' ? (
        <RegularMeetingsPanel />
      ) : (
        <SlackAdmissionsPanel />
      )}
    </section>
  );
}
