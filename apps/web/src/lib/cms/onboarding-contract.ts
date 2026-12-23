import { z } from 'zod';

import { identity, key, positions } from './admissions-contract';

export const onboardingStages = ['CONFIRMED', 'WAITLIST', 'WITHDRAWN'] as const;
export const onboardingSources = ['INITIAL_PASS', 'WAITLIST', 'WAITLIST_PROMOTED', 'INTERNAL'] as const;
export const slackStatuses = ['PENDING', 'JOINED', 'DEACTIVATE_NEEDED', 'DEACTIVATED'] as const;
export const otStatuses = ['PENDING', 'ATTENDING', 'LATE', 'ABSENT'] as const;
export const emailTemplateKinds = ['INITIAL_PASS', 'WAITLIST_NOTICE', 'WAITLIST_PROMOTED'] as const;

export type OnboardingStage = (typeof onboardingStages)[number];
export type OnboardingSource = (typeof onboardingSources)[number];
export type SlackStatus = (typeof slackStatuses)[number];
export type OtStatus = (typeof otStatuses)[number];
export type EmailTemplateKind = (typeof emailTemplateKinds)[number];

export class OnboardingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OnboardingValidationError';
  }
}

const optionalUrl = z
  .string()
  .trim()
  .max(1000)
  .refine((value) => !value || /^https:\/\/\S+$/i.test(value), {
    message: '슬랙 초대 링크는 https://로 시작하는 주소여야 합니다.',
  });

export const onboardingRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sync-from-event'), cohortId: key, eventId: key }),
  z.object({
    action: z.literal('save-settings'),
    cohortId: key,
    slackInviteUrl: optionalUrl,
    initialPassSubject: z.string().max(200),
    initialPassBody: z.string().max(10000),
    waitlistNoticeSubject: z.string().max(200),
    waitlistNoticeBody: z.string().max(10000),
    waitlistPromotedSubject: z.string().max(200),
    waitlistPromotedBody: z.string().max(10000),
  }),
  identity.extend({
    action: z.literal('add-internal'),
    cohortId: key,
    position: z.enum(positions),
    memo: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal('import-internals'),
    cohortId: key,
    rows: z
      .array(
        identity.extend({
          position: z.enum(positions),
          otStatus: z.enum(otStatuses).optional(),
          memo: z.string().max(500).optional(),
        }),
      )
      .min(1)
      .max(200),
  }),
  identity.extend({
    action: z.literal('update-internal'),
    cohortId: key,
    memberId: key,
    position: z.enum(positions),
  }),
  z.object({ action: z.literal('delete-member'), cohortId: key, memberId: key }),
  z.object({
    action: z.literal('update-member'),
    cohortId: key,
    memberId: key,
    otStatus: z.enum(otStatuses).optional(),
    memo: z.string().max(500).optional(),
    slackStatus: z.enum(slackStatuses).optional(),
    slackManualOverride: z.boolean().optional(),
    waitlistRank: z.number().int().positive().max(1000).nullable().optional(),
  }),
  z.object({ action: z.literal('promote'), cohortId: key, memberId: key }),
  z.object({ action: z.literal('demote'), cohortId: key, memberId: key }),
  z.object({ action: z.literal('withdraw'), cohortId: key, memberId: key }),
  z.object({ action: z.literal('restore'), cohortId: key, memberId: key }),
  z.object({ action: z.literal('sync-slack'), cohortId: key }),
  z.object({
    action: z.literal('send-test-email'),
    cohortId: key,
    templateKind: z.enum(emailTemplateKinds),
    toEmail: z.email().max(254),
  }),
  z.object({
    action: z.literal('send-emails'),
    cohortId: key,
    templateKind: z.enum(emailTemplateKinds),
    memberIds: z.array(key).min(1).max(100),
    resend: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('create-attendance-session'),
    cohortId: key,
    sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜는 YYYY-MM-DD 형식이어야 합니다.'),
    title: z.string().trim().min(1, '출석부 이름을 입력해 주세요.').max(80),
  }),
  z.object({
    action: z.literal('delete-attendance-session'),
    cohortId: key,
    sessionId: key,
  }),
  z.object({
    action: z.literal('toggle-attendance'),
    cohortId: key,
    sessionId: key,
    memberId: key,
    attended: z.boolean(),
  }),
  z.object({
    action: z.literal('send-slack-dm'),
    cohortId: key,
    channelId: z.string().regex(/^[CG][A-Z0-9]{2,49}$/),
    names: z.array(z.string().trim().min(1).max(40)).min(1).max(30),
    template: z.string().trim().min(1).max(2000),
  }),
]);

export type OnboardingRequest = z.infer<typeof onboardingRequest>;

export type OnboardingSettings = {
  cohortId: number;
  slackInviteUrl: string;
  initialPassSubject: string;
  initialPassBody: string;
  waitlistNoticeSubject: string;
  waitlistNoticeBody: string;
  waitlistPromotedSubject: string;
  waitlistPromotedBody: string;
  updatedAt: string | null;
};

export type OnboardingEmailLogSummary = {
  status: 'SENT' | 'FAILED';
  sentAt: string;
  errorMessage: string | null;
};

export type OnboardingMemberItem = {
  id: number;
  cohortId: number;
  applicationId: number | null;
  position: (typeof positions)[number];
  name: string;
  email: string;
  stage: OnboardingStage;
  entrySource: OnboardingSource;
  waitlistRank: number | null;
  slackStatus: SlackStatus;
  slackUserId: string | null;
  slackManualOverride: boolean;
  otStatus: OtStatus;
  memo: string;
  initialPassEmail: OnboardingEmailLogSummary | null;
  waitlistNoticeEmail: OnboardingEmailLogSummary | null;
  waitlistPromotedEmail: OnboardingEmailLogSummary | null;
};

export type OnboardingTrackSummary = {
  confirmed: number;
  waitlist: number;
  withdrawn: number;
};

export type OnboardingSummary = {
  confirmed: number;
  waitlist: number;
  withdrawn: number;
  slackPending: number;
  slackDeactivateNeeded: number;
  emailUnsent: number;
  byTrack: {
    APP: OnboardingTrackSummary;
    BACKEND: OnboardingTrackSummary;
    FRONTEND: OnboardingTrackSummary;
    DESIGNER: OnboardingTrackSummary;
  };
};

export type OnboardingAttendanceSession = {
  id: number;
  cohortId: number;
  sessionDate: string;
  title: string;
  checkedIn: Record<number, string>;
};

export type OnboardingWorkspace = {
  cohort: { id: number; ordinal: number };
  settings: OnboardingSettings;
  members: OnboardingMemberItem[];
  attendanceSessions: OnboardingAttendanceSession[];
  summary: OnboardingSummary;
  mailConfigured: boolean;
  slackConfigured: boolean;
};
