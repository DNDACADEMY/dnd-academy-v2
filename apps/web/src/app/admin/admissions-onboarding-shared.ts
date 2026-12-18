import type {
  EmailTemplateKind,
  OnboardingMemberItem,
  OnboardingWorkspace,
  OtStatus,
  SlackStatus,
} from '@/lib/cms/onboarding-contract';

export type TrackFilter = 'ALL' | 'DEV' | 'APP' | 'BACKEND' | 'FRONTEND' | 'DESIGNER';
export type StageFilter = 'ALL' | 'CONFIRMED' | 'INTERNAL' | 'WAITLIST' | 'WITHDRAWN';
export type BadgeTone = 'neutral' | 'success' | 'danger' | 'warning' | 'info';

export const slackLabels: Record<SlackStatus, string> = {
  PENDING: '미입장',
  JOINED: '입장 완료 (O)',
  DEACTIVATE_NEEDED: '비활성화 필요',
  DEACTIVATED: '비활성화 완료',
};

export const otLabels: Record<OtStatus, string> = {
  PENDING: '미확인',
  ATTENDING: '참석 (O)',
  LATE: '지각',
  ABSENT: '불참',
};

export const otSurveyLabels: Record<OtStatus, string> = {
  PENDING: '미확인',
  ATTENDING: '참석 예정',
  LATE: '지각 예정',
  ABSENT: '불참 예정',
};

export const otTones: Record<OtStatus, BadgeTone> = {
  PENDING: 'neutral',
  ATTENDING: 'success',
  LATE: 'warning',
  ABSENT: 'danger',
};

export const templateKindShortLabels: Record<EmailTemplateKind, string> = {
  INITIAL_PASS: '최초 합격',
  WAITLIST_NOTICE: '예비 합격',
  WAITLIST_PROMOTED: '예비 추합',
};

export const templateKindFullLabels: Record<EmailTemplateKind, string> = {
  INITIAL_PASS: '최초 합격 안내 메일',
  WAITLIST_NOTICE: '예비 합격 안내 메일',
  WAITLIST_PROMOTED: '예비 추합 안내 메일',
};

export function matchesTrack(position: OnboardingMemberItem['position'], filter: TrackFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'DEV') return position !== 'DESIGNER';
  if (filter === 'APP') return position === 'ANDROID' || position === 'IOS';
  return position === filter;
}

export function entrySourceBadge(member: OnboardingMemberItem): { label: string; tone: BadgeTone } {
  if (member.entrySource === 'INTERNAL') return { label: '내부 지원', tone: 'info' };
  if (member.entrySource === 'WAITLIST_PROMOTED') {
    return { label: member.waitlistRank ? `예비 ${member.waitlistRank} 추합` : '예비 추합', tone: 'warning' };
  }
  if (member.entrySource === 'WAITLIST') {
    return { label: member.waitlistRank ? `예비 ${member.waitlistRank}` : '예비', tone: 'neutral' };
  }
  return { label: '최초 합격', tone: 'info' };
}

export function attendanceSourceBadge(member: OnboardingMemberItem): { label: string; tone: BadgeTone } {
  if (member.entrySource === 'INTERNAL') return { label: '내부', tone: 'info' };
  if (member.entrySource === 'WAITLIST_PROMOTED') return { label: '추합', tone: 'warning' };
  return { label: '최초 합격', tone: 'neutral' };
}

export function memberEmailLog(member: OnboardingMemberItem) {
  if (member.stage === 'WAITLIST') return { kind: 'WAITLIST_NOTICE' as const, log: member.waitlistNoticeEmail };
  if (member.entrySource === 'INITIAL_PASS') return { kind: 'INITIAL_PASS' as const, log: member.initialPassEmail };
  if (member.entrySource === 'WAITLIST_PROMOTED') {
    return { kind: 'WAITLIST_PROMOTED' as const, log: member.waitlistPromotedEmail };
  }
  return null;
}

export function isEligibleForBulkTemplate(member: OnboardingMemberItem, templateKind: EmailTemplateKind) {
  if (templateKind === 'WAITLIST_NOTICE') return member.stage === 'WAITLIST';
  return member.stage === 'CONFIRMED' && member.entrySource === templateKind;
}

export function patchMemberInWorkspace(
  prev: OnboardingWorkspace,
  memberId: number,
  patch: Partial<OnboardingMemberItem>,
): OnboardingWorkspace {
  const members = prev.members.map((item) => (item.id === memberId ? { ...item, ...patch } : item));
  let slackPending = 0;
  let slackDeactivateNeeded = 0;
  for (const item of members) {
    if (item.stage === 'CONFIRMED' && item.slackStatus === 'PENDING') slackPending += 1;
    if (item.slackStatus === 'DEACTIVATE_NEEDED') slackDeactivateNeeded += 1;
  }
  return {
    ...prev,
    members,
    summary: { ...prev.summary, slackPending, slackDeactivateNeeded },
  };
}
