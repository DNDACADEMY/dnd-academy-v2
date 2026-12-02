import type { EventStatus } from '@dnd-academy/core';
import { renderToStaticMarkup } from 'react-dom/server';

import type { PublicRecruitment } from '@/lib/cms/recruitment-contract';

import RecruitmentSchedule from './RecruitmentSchedule';

const legacy = {
  status: 'UPCOMING',
  applicationStartDateTime: '2026/11/16 00:00:00',
  applicationEndDateTime: '2026/12/07 00:00:00',
  applicantAcceptanceDateTime: '2026/12/19 00:00:00',
} satisfies EventStatus;

const recruitment: PublicRecruitment = {
  cohort: 16,
  applicationMode: 'auto',
  startsAt: '2026-11-15T15:00:00Z',
  endsAt: '2026-12-06T15:00:00Z',
  developerUrl: 'https://example.com/developer',
  designerUrl: 'https://example.com/designer',
  notificationUrl: 'https://example.com/notify',
  passboardMode: 'auto',
  announcement: { ready: false, startsAt: '2026-12-18T15:00:00Z', endsAt: null },
};

const render = (settings: PublicRecruitment | null) =>
  renderToStaticMarkup(<RecruitmentSchedule recruitment={settings} eventStatus={legacy} className="schedule" />);

it('shows the public closing date in Seoul time and withholds an unready announcement', () => {
  const html = render(recruitment);

  expect(html).toContain('<time dateTime="2026-12-06T15:00:00Z">2026년 12월 7일 00:00</time>');
  expect(html).not.toContain('2026-12-18T15:00:00Z');
  expect(html).not.toContain('example.com');
});

it('honors the controls for each schedule independently', () => {
  const settings = {
    ...recruitment,
    applicationMode: 'hidden',
    announcement: { ready: true, startsAt: '2026-12-18T15:00:00Z', endsAt: null },
  } as const;

  expect(render(settings)).toContain('2026년 12월 19일 00:00');
  expect(render(settings)).not.toContain('지원 마감');
  expect(render({ ...settings, passboardMode: 'hidden' })).toBe('');
});
