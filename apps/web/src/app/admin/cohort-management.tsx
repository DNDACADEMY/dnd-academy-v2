import Link from 'next/link';

import { readCohortEvents } from '@/lib/cms/admissions';
import type { Permission } from '@/lib/cms/permissions';
import { readCohortRecruitment } from '@/lib/cms/recruitment';
import { database } from '@/lib/cms/supabase';

import { adminHref, type AdminCohort, cohortScheduleTabs, type CohortScheduleTab } from './admin-route';
import { CohortActivity } from './cohort-activity';
import { CohortAnnouncements } from './cohort-announcements';
import { RecruitmentControlsPanel } from './recruitment-controls-panel';

import styles from './styles.module.scss';

const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
const day = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
const when = (date: string) => kst.format(new Date(date));

export default async function CohortManagement({
  permissions,
  cohort,
  activeCohortId,
  eventId,
  tab,
}: {
  permissions: Permission[];
  cohort?: AdminCohort;
  activeCohortId: number | null;
  eventId?: number;
  tab: CohortScheduleTab;
}) {
  const canEditAdmissions = permissions.includes('admissions');
  const canEditActivity = permissions.includes('content');
  const cohortNumber = cohort?.ordinal;
  const register = canEditAdmissions && (
    <Link
      className={styles.primary}
      href={adminHref({ section: 'cohorts', tab, cohortNumber, event: eventId, modal: 'new-cohort' })}
    >
      ＋ 새 기수 등록
    </Link>
  );

  if (!cohort) {
    return (
      <section className={styles.card}>
        <header className={styles.cardHeading}>
          <div>
            <h1>기수 · 일정 관리</h1>
            <p>등록된 기수가 없습니다.</p>
          </div>
          {register}
        </header>
      </section>
    );
  }

  const db = database();
  const [periods, recruitment, recruitmentDates, events] = await Promise.all([
    db.from('cohort_week_periods').select('week,starts_on,ends_on').eq('cohort_id', cohort.id).order('week'),
    canEditAdmissions ? readCohortRecruitment(cohort.id) : null,
    !canEditAdmissions
      ? db.from('recruitment_controls').select('starts_at,ends_at').eq('cohort_id', cohort.id).maybeSingle()
      : null,
    readCohortEvents(cohort.id),
  ]);
  if (periods.error || recruitmentDates?.error) throw new Error('기수 일정을 불러오지 못했습니다.');
  const start = recruitment?.startsAt ?? recruitmentDates?.data?.starts_at;
  const end = recruitment?.endsAt ?? recruitmentDates?.data?.ends_at;
  const isLive = cohort.id === activeCohortId;
  const event = events.find(({ id }) => id === eventId) ?? events.find(({ is_current }) => is_current) ?? events[0];
  const eventMissing = eventId !== undefined && !events.some(({ id }) => id === eventId);

  return (
    <section className={styles.fields}>
      <header className={styles.pageHeading}>
        <h1>{cohort.ordinal}기 · 일정 관리</h1>
        {register}
      </header>

      <dl className={styles.cohortScheduleSummary} aria-label="기수 일정 요약">
        <div>
          <dt>홈페이지</dt>
          <dd>
            <span className={styles.pill} data-tone={isLive ? 'success' : 'neutral'}>
              {isLive ? '홈페이지 모집 기수' : '조회 기수'}
            </span>
          </dd>
        </div>
        <div>
          <dt>모집 기간</dt>
          <dd>{start && end ? `${day.format(new Date(start))} ~ ${day.format(new Date(end))}` : '미설정'}</dd>
        </div>
        <div>
          <dt>합격 발표</dt>
          <dd>
            {event ? `${day.format(new Date(event.starts_at))} · ${event.ready ? '준비 완료' : '준비 전'}` : '미설정'}
          </dd>
        </div>
        <div>
          <dt>활동 주차</dt>
          <dd>{periods.data.length ? `${periods.data.length}주` : '미설정'}</dd>
        </div>
      </dl>

      <nav className={styles.tabs} aria-label="기수 일정 업무">
        {Object.entries(cohortScheduleTabs).map(([value, label]) => (
          <Link
            key={value}
            href={adminHref(
              { section: 'cohorts', cohortNumber, tab: value, event: value === 'announcements' ? eventId : undefined },
              value === 'announcements' ? '#announcements' : '',
            )}
            aria-current={value === tab ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === 'settings' &&
        (canEditAdmissions ? (
          <RecruitmentControlsPanel
            key={cohort.id}
            initial={recruitment}
            cohortId={cohort.id}
            initialActiveCohortId={activeCohortId}
          />
        ) : (
          <section className={styles.card} aria-label="모집 일정">
            <h2>모집 기간</h2>
            <p>{start && end ? `${when(start)} ~ ${when(end)} (KST)` : '모집 일정 미설정'}</p>
          </section>
        ))}

      {tab === 'announcements' && (
        <section id="announcements" aria-label="합격 발표">
          {eventMissing ? (
            <div className={styles.card}>
              <p role="alert">선택한 기수에서 요청한 발표 이벤트를 찾을 수 없습니다.</p>
              <Link
                className={styles.secondary}
                href={adminHref({ section: 'cohorts', tab, cohortNumber }, '#announcements')}
              >
                {cohort.ordinal}기 발표 일정 보기
              </Link>
            </div>
          ) : canEditAdmissions ? (
            <CohortAnnouncements
              key={`${cohort.id}:${eventId ?? ''}`}
              cohort={cohort}
              initial={events}
              selected={eventId}
            />
          ) : (
            <div className={styles.card}>
              <h2>합격 발표 일정</h2>
              {events.length ? (
                <ul>
                  {events.map((item) => (
                    <li key={item.id}>
                      <strong>{item.name}</strong> · {when(item.starts_at)} (KST)
                      {item.ends_at ? ` ~ ${when(item.ends_at)} (KST)` : ''}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>발표 일정 미설정</p>
              )}
            </div>
          )}
        </section>
      )}

      {tab === 'activity' && (
        <CohortActivity
          key={cohort.id}
          id={cohort.id}
          ordinal={cohort.ordinal}
          initial={periods.data}
          editable={canEditActivity}
        />
      )}
    </section>
  );
}
