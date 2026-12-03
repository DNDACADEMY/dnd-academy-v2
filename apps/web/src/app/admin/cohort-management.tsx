import Link from 'next/link';

import type { Permission } from '@/lib/cms/permissions';
import { readCohortRecruitment } from '@/lib/cms/recruitment';
import { database } from '@/lib/cms/supabase';

import { CohortActivity } from './cohort-activity';
import { CohortAnnouncements } from './cohort-announcements';
import { RecruitmentControlsPanel } from './recruitment-controls-panel';

import styles from './styles.module.scss';

const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
const when = (date: string) => kst.format(new Date(date));

export default async function CohortManagement({
  permissions,
  cohortId,
  eventId,
}: {
  permissions: Permission[];
  cohortId?: number;
  eventId?: number;
}) {
  const db = database();
  const [cohorts, active] = await Promise.all([
    db.from('cohorts').select('id,ordinal').order('ordinal', { ascending: false }),
    db.from('recruitment_controls').select('cohort_id').eq('singleton', true).maybeSingle(),
  ]);
  if (cohorts.error || active.error) throw new Error('기수 목록을 불러오지 못했습니다.');
  const activeCohortId = active.data?.cohort_id ?? null;
  const cohort =
    cohorts.data.find(({ id }) => id === cohortId) ??
    cohorts.data.find(({ id }) => id === activeCohortId) ??
    cohorts.data[0];
  const canEditAdmissions = permissions.includes('admissions');
  const canEditActivity = permissions.includes('content');

  if (!cohort)
    return (
      <section className={styles.card}>
        <h1>기수 관리</h1>
        <p>등록된 기수가 없습니다.</p>
        {canEditAdmissions && <Link href="/admin?section=admissions&tab=cohorts">기수 등록</Link>}
      </section>
    );

  const [periods, recruitment, events, recruitmentDates, eventDates] = await Promise.all([
    db.from('cohort_week_periods').select('week,starts_on,ends_on').eq('cohort_id', cohort.id).order('week'),
    canEditAdmissions ? readCohortRecruitment(cohort.id) : null,
    canEditAdmissions
      ? db
          .from('admission_events')
          .select('id,cohort_id,name,starts_at,ends_at,ready,is_current')
          .eq('cohort_id', cohort.id)
          .order('id', { ascending: false })
      : null,
    !canEditAdmissions
      ? db.from('recruitment_controls').select('starts_at,ends_at').eq('cohort_id', cohort.id).maybeSingle()
      : null,
    !canEditAdmissions
      ? db
          .from('admission_events')
          .select('id,name,starts_at,ends_at')
          .eq('cohort_id', cohort.id)
          .order('id', { ascending: false })
      : null,
  ]);
  if (periods.error || events?.error || recruitmentDates?.error || eventDates?.error)
    throw new Error('기수 일정을 불러오지 못했습니다.');

  return (
    <section className={styles.fields}>
      <header className={styles.pageHeading}>
        <div>
          <h1>기수 관리</h1>
          <p>모집, 합격 발표, 활동 일정을 기수별로 관리합니다.</p>
        </div>
        {canEditAdmissions && <Link href="/admin?section=admissions&tab=cohorts">기수 등록</Link>}
      </header>
      <details key={cohort.id} className={styles.card}>
        <summary>
          {cohort.ordinal}기{cohort.id === activeCohortId ? ' · 홈페이지 모집 기수' : ''}
        </summary>
        <nav className={styles.buttons} aria-label="기수 선택">
          {cohorts.data.map(({ id, ordinal }) => (
            <Link
              key={id}
              href={`/admin?section=cohorts&cohort=${id}`}
              aria-current={cohort.id === id ? 'page' : undefined}
            >
              {ordinal}기{id === activeCohortId ? ' · 홈페이지' : ''}
            </Link>
          ))}
        </nav>
      </details>
      {canEditAdmissions && (
        <>
          <RecruitmentControlsPanel
            key={cohort.id}
            initial={recruitment}
            cohortId={cohort.id}
            initialActiveCohortId={activeCohortId}
          />
          <section id="announcements" aria-label="합격 발표">
            <CohortAnnouncements
              key={`${cohort.id}:${eventId ?? ''}`}
              cohort={cohort}
              initial={events?.data ?? []}
              selected={eventId}
            />
          </section>
        </>
      )}
      {!canEditAdmissions && (
        <section className={styles.card} aria-label="모집과 합격 발표 일정">
          <h2>모집 일정</h2>
          <p>
            {recruitmentDates?.data
              ? `${when(recruitmentDates.data.starts_at)} ~ ${when(recruitmentDates.data.ends_at)} (KST)`
              : '모집 일정 미설정'}
          </p>
          <h2>합격 발표 일정</h2>
          {eventDates?.data?.length ? (
            <ul>
              {eventDates.data.map((event) => (
                <li key={event.id}>
                  {event.name} · {when(event.starts_at)} (KST){event.ends_at ? ` ~ ${when(event.ends_at)} (KST)` : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p>발표 일정 미설정</p>
          )}
        </section>
      )}
      <CohortActivity
        key={cohort.id}
        id={cohort.id}
        ordinal={cohort.ordinal}
        initial={periods.data}
        editable={canEditActivity}
      />
    </section>
  );
}
