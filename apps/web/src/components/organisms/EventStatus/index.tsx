'use client';

import 'dayjs/locale/ko';
import type { EventStatus as Event } from '@dnd-academy/core';
import { Badge } from '@dnd-academy/ui';

import { useRecruitment } from '@/components/global/RecruitmentProvider';
import useCountdown from '@/hooks/useCountdown';
import { CURRENT_FLAG } from '@/lib/constants';
import { parseEventDateTime } from '@/utils/parseEventDateTime';

type Props = {
  eventStatus: Event;
};

const formatRecruitmentDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
});

type ConfiguredRecruitment = Extract<ReturnType<typeof useRecruitment>, { kind: 'configured' }>;

function configuredBadge({ settings, display }: ConfiguredRecruitment) {
  const { cohort, startsAt, announcement, applicationMode, passboardMode } = settings;
  if (display.application === 'open') {
    return <Badge label={`DND ${cohort}기 모집 중`} variant="success" />;
  }
  if (applicationMode === 'auto' && display.applicationUpcoming) {
    const date = formatRecruitmentDate.format(new Date(startsAt));
    return <Badge label={`${date} ${cohort}기 모집 시작`} variant="notice" />;
  }
  if (passboardMode === 'auto' && announcement?.ready && display.announcementUpcoming) {
    const date = formatRecruitmentDate.format(new Date(announcement.startsAt));
    return <Badge label={`${date} ${cohort}기 모집 발표 📢`} variant="success" />;
  }
  return null;
}

function EventStatus({ eventStatus }: Props) {
  const recruitment = useRecruitment();
  switch (recruitment.kind) {
    case 'unavailable':
      return null;
    case 'configured':
      return configuredBadge(recruitment);
    case 'legacy':
      return <LegacyEventStatus eventStatus={eventStatus} />;
  }
}

function LegacyEventStatus({ eventStatus }: Props) {
  const { applicationStartDateTime, applicationEndDateTime, applicantAcceptanceDateTime, status } = eventStatus;
  const applicationStartDateCountdown = useCountdown(applicationStartDateTime);
  const applicationEndDateCountdown = useCountdown(applicationEndDateTime);
  const acceptanceCountdown = useCountdown(applicantAcceptanceDateTime);

  if (applicationStartDateCountdown !== 'END') {
    return <Badge label={`DND는 ${CURRENT_FLAG}기 모집까지 ${applicationStartDateCountdown}`} variant="notice" />;
  }

  if (status === 'HOT') {
    return <Badge label={eventStatus.label || 'DND는 문의 폭주 🔥🔥🔥'} variant="error" />;
  }

  if (status === 'INACTIVE') {
    return <Badge label={eventStatus.label || 'DND는 휴가중 🏖'} variant="info" />;
  }

  if (applicationEndDateCountdown !== 'END') {
    return <Badge label={`DND는 ${CURRENT_FLAG}기 모집 마감까지 ${applicationEndDateCountdown}`} variant="success" />;
  }

  if (acceptanceCountdown !== 'END') {
    const acceptanceDate = parseEventDateTime(applicantAcceptanceDateTime).locale('ko').format('MM월 DD일 (ddd)');
    return <Badge label={`${acceptanceDate} 모집 발표 📢`} variant="success" />;
  }

  if (status === 'ACTIVE') {
    return <Badge label={eventStatus.label || `DND는 ${CURRENT_FLAG}기 진행중`} variant="success" />;
  }
  return null;
}

export default EventStatus;
