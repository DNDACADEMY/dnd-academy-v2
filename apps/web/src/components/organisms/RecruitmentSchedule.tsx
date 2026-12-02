import type { EventStatus } from '@dnd-academy/core';

import type { PublicRecruitment } from '@/lib/cms/recruitment-contract';
import { CURRENT_FLAG } from '@/lib/constants';
import { parseEventDateTime } from '@/utils/parseEventDateTime';

const dateTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function legacyDate(value: string) {
  const parsed = parseEventDateTime(value);
  return parsed.isValid() ? parsed.toISOString() : undefined;
}

function publicDates(settings: PublicRecruitment | null, legacy: EventStatus) {
  if (!settings) {
    if (legacy.status === 'INACTIVE') return;
    return {
      cohort: CURRENT_FLAG,
      startsAt: legacyDate(legacy.applicationStartDateTime),
      endsAt: legacyDate(legacy.applicationEndDateTime),
      announcementAt: legacyDate(legacy.applicantAcceptanceDateTime),
    };
  }

  const showApplications = settings.applicationMode === 'auto' || settings.applicationMode === 'open';
  return {
    cohort: settings.cohort,
    startsAt: showApplications ? settings.startsAt : undefined,
    endsAt: showApplications ? settings.endsAt : undefined,
    announcementAt:
      settings.passboardMode !== 'hidden' && settings.announcement?.ready ? settings.announcement.startsAt : undefined,
  };
}

function ScheduleTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

export default function RecruitmentSchedule({
  recruitment,
  eventStatus,
  className,
}: {
  recruitment: PublicRecruitment | null;
  eventStatus: EventStatus;
  className: string;
}) {
  const schedule = publicDates(recruitment, eventStatus);
  if (!schedule) return null;

  const { cohort, startsAt, endsAt, announcementAt } = schedule;
  if (!(startsAt && endsAt) && !announcementAt) return null;

  return (
    <section className={className} aria-labelledby="home-recruitment-heading">
      <h2 id="home-recruitment-heading">
        DND {cohort}기 모집 일정 <span>(한국 시간)</span>
      </h2>
      <dl>
        {startsAt && endsAt && (
          <>
            <div>
              <dt>지원 시작</dt>
              <dd>
                <ScheduleTime value={startsAt} />
              </dd>
            </div>
            <div>
              <dt>지원 마감</dt>
              <dd>
                <ScheduleTime value={endsAt} />
              </dd>
            </div>
          </>
        )}
        {announcementAt && (
          <div>
            <dt>합격 발표</dt>
            <dd>
              <ScheduleTime value={announcementAt} />
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
