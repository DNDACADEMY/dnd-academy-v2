import 'server-only';
import { JWT } from 'google-auth-library';
import { unstable_cache } from 'next/cache';
import { z } from 'zod';

import { GA_EVENT } from '@/lib/constants/gaEvent';

import { readRecruitmentControls } from './recruitment';
import type { RecruitmentAnalytics } from './recruitment-analytics-contract';

const dayInSeoul = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' });
const siteHost = 'dnd.ac';
const select = (name: string) => ({ name });
const exact = (fieldName: string, value: string) => ({
  filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: true } },
});

type ReportRow = { dimensionValues?: { value: string }[]; metricValues: { value: string }[] };
type Report = {
  rows?: ReportRow[];
  metadata?: { timeZone?: string; subjectToThresholding?: boolean; dataLossFromOtherRow?: boolean };
};

let client: JWT | undefined;

const readReport = unstable_cache(
  async (
    propertyId: string,
    startDate: string,
    endDate: string,
    cohort: string,
  ): Promise<Extract<RecruitmentAnalytics, { status: 'available' }>> => {
    const base = { dateRanges: [{ startDate, endDate }] };
    const host = exact('hostName', siteHost);
    const { data } = await (client ??= new JWT({
      email: process.env.GOOGLE_CLIENT_EMAIL,
      key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
    })).request<{ reports: Report[] }>({
      url: `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`,
      method: 'POST',
      timeout: 8000,
      data: {
        requests: [
          {
            ...base,
            metrics: [select('sessions'), select(`sessionKeyEventRate:${GA_EVENT.APPLICATION_FORM_CLICK}`)],
            dimensionFilter: host,
          },
          {
            ...base,
            dimensions: [select('sessionSource')],
            metrics: [select('sessions')],
            dimensionFilter: host,
            orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
            limit: 10,
          },
          {
            ...base,
            dimensions: [select('customEvent:form_type')],
            metrics: [select('eventCount')],
            dimensionFilter: {
              andGroup: {
                expressions: [
                  host,
                  exact('eventName', GA_EVENT.APPLICATION_FORM_CLICK),
                  exact('customEvent:recruitment_cohort', cohort),
                ],
              },
            },
          },
        ],
      },
    });

    const [totals, channels, clicks] = data.reports;
    if (!totals || !channels || !clicks || totals.metadata?.timeZone !== 'Asia/Seoul') {
      throw new Error('Recruitment analytics requires a complete report and a GA property in Asia/Seoul');
    }

    const sessions = Number(totals.rows?.[0]?.metricValues[0]?.value ?? 0);
    const rate = totals.rows?.[0]?.metricValues[1]?.value;
    const forms = { designer: 0, developer: 0 };
    for (const row of clicks.rows ?? []) {
      const form = row.dimensionValues?.[0]?.value;
      if (form === 'designer' || form === 'developer') forms[form] = Number(row.metricValues[0].value);
    }

    return {
      status: 'available',
      startDate,
      endDate,
      sessions,
      formClickRate: sessions && rate !== undefined ? Number(rate) : null,
      forms,
      sources: (channels.rows ?? []).map((row) => ({
        source: row.dimensionValues?.[0]?.value ?? '(not set)',
        sessions: Number(row.metricValues[0].value),
      })),
      partial: data.reports.some(
        (report) => report.metadata?.subjectToThresholding || report.metadata?.dataLossFromOtherRow,
      ),
    };
  },
  ['recruitment-analytics-v1'],
  { revalidate: 900 },
);

export async function readRecruitmentAnalytics(ordinal: number): Promise<RecruitmentAnalytics> {
  const propertyId = process.env.DND_GA4_PROPERTY_ID ?? '';
  const trackingStart = z.iso.date().safeParse(process.env.DND_GA4_RECRUITMENT_TRACKING_START_DATE);
  if (
    !/^\d+$/.test(propertyId) ||
    !trackingStart.success ||
    !process.env.GOOGLE_CLIENT_EMAIL ||
    !process.env.GOOGLE_PRIVATE_KEY
  ) {
    return { status: 'unconfigured' };
  }

  const controls = await readRecruitmentControls();
  if (controls?.cohort !== ordinal) return { status: 'cohort_unavailable' };

  const startDate = [dayInSeoul.format(new Date(controls.startsAt)), trackingStart.data].sort()[1];
  const lastDay = dayInSeoul.format(new Date(Date.parse(controls.endsAt) - 1));
  const endDate = [lastDay, dayInSeoul.format(new Date())].sort()[0];
  if (startDate > endDate) return { status: 'pending' };

  return readReport(propertyId, startDate, endDate, String(ordinal));
}
