import dynamic from 'next/dynamic';
import Link from 'next/link';

import type { MeetingPanelData } from '@/lib/cms/regular-meeting-contract';
import type { SlackAdmissionView } from '@/lib/cms/slack-admissions-contract';
import type { StandaloneNoticeWorkspace, WeeklyNoticeWorkspace } from '@/lib/cms/slack-notice-contract';

import { adminHref, type adminRoute } from './admin-route';

import styles from './styles.module.scss';

const RegularMeetingsPanel = dynamic(() => import('./regular-meetings-panel'));
const SlackAdmissionsPanel = dynamic(() => import('./slack-admissions-panel').then((mod) => mod.SlackAdmissionsPanel));
const StandaloneNoticesPanel = dynamic(() => import('./standalone-notices-panel'));
const WeeklyNoticesPanel = dynamic(() => import('./weekly-notices-panel'));

type SlackTab = Extract<ReturnType<typeof adminRoute>, { section: 'weekly-notices' }>['tab'];

export type AdminSlackInitialData =
  | { tab: 'weekly'; workspace: WeeklyNoticeWorkspace }
  | { tab: 'standalone'; workspace: StandaloneNoticeWorkspace }
  | { tab: 'regular-meetings'; data: MeetingPanelData }
  | { tab: 'recruitment-alerts'; view: SlackAdmissionView };

export default function AdminSlackWorkspace({
  tab,
  cohortId,
  cohortNumber,
  week,
  hasAdmissions,
  hasContent,
  initialData,
}: {
  tab: SlackTab;
  cohortId?: number;
  cohortNumber?: number;
  week?: number;
  hasAdmissions: boolean;
  hasContent: boolean;
  initialData?: AdminSlackInitialData;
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
        <WeeklyNoticesPanel
          key={`${cohortId}:${week}`}
          cohortId={cohortId}
          initialWeek={week}
          initialWorkspace={initialData?.tab === 'weekly' ? initialData.workspace : undefined}
        />
      ) : showStandaloneNotices ? (
        <StandaloneNoticesPanel
          key={cohortId}
          cohortId={cohortId}
          initialWorkspace={initialData?.tab === 'standalone' ? initialData.workspace : undefined}
        />
      ) : tab === 'regular-meetings' ? (
        <RegularMeetingsPanel initialData={initialData?.tab === 'regular-meetings' ? initialData.data : undefined} />
      ) : (
        <SlackAdmissionsPanel initialView={initialData?.tab === 'recruitment-alerts' ? initialData.view : undefined} />
      )}
    </section>
  );
}
