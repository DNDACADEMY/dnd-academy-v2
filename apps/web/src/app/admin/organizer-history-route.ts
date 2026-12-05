import { z } from 'zod';

import { type SubmissionHistoryFilter, submissionLinkStates } from '@/lib/cms/submission-contract';

import { adminHref, type AdminQuery, adminQueryParams } from './admin-route';

const cursorSchema = z.tuple([z.iso.datetime({ offset: true }), z.guid()]);

export function readOrganizerHistoryFilter(query: AdminQuery): SubmissionHistoryFilter {
  const cursor = cursorSchema.safeParse(typeof query.linkBefore === 'string' ? query.linkBefore.split('~') : []);
  return {
    label:
      typeof query.linkLabel === 'string'
        ? Array.from(query.linkLabel.normalize('NFC').trim()).slice(0, 160).join('') || undefined
        : undefined,
    state: submissionLinkStates.find((state) => state === query.linkState),
    cursor: cursor.success ? { at: cursor.data[0], id: cursor.data[1] } : undefined,
  };
}

export function organizerHistoryParams(filter?: SubmissionHistoryFilter) {
  return {
    linkLabel: filter?.label,
    linkState: filter?.state,
    linkBefore: filter?.cursor ? `${filter.cursor.at}~${filter.cursor.id}` : undefined,
  };
}

export function organizerHistoryHref(query: AdminQuery, filter: SubmissionHistoryFilter) {
  return adminHref({ ...adminQueryParams(query), ...organizerHistoryParams(filter) });
}
