import { z } from 'zod';

import {
  admissionsRequest,
  type AdmissionsEventSelection,
  type AdmissionsSelection,
  type AdmissionsState,
  type AdmissionsWriteResult,
} from './admissions-contract';
import { blindIndex, encryptIdentity } from './identity';
import { database, DatabaseError, rpc } from './supabase';

function hashes({ name, email }: { name: string; email: string }) {
  return { nameHash: blindIndex('name', name), emailHash: blindIndex('email', email) };
}

export function readAdmissions(actor: string, eventId?: number, identity?: { name: string; email: string }) {
  const indexed = identity && hashes(identity);
  return rpc<AdmissionsState>('admissions_read', {
    actor,
    selected_event: eventId ?? null,
    name_hash: indexed?.nameHash ?? null,
    email_hash: indexed?.emailHash ?? null,
  });
}

export async function readCohortEvents(cohortId: number): Promise<AdmissionsState['events']> {
  const { data, error } = await database()
    .from('admission_events')
    .select('id,cohort_id,name,starts_at,ends_at,ready,is_current')
    .eq('cohort_id', cohortId)
    .order('id', { ascending: false });
  if (error) throw new DatabaseError(error.code);
  return data;
}

export function readAdmissionsSelection(actor: string, selection: AdmissionsSelection) {
  return rpc<AdmissionsState['cohorts'] | AdmissionsEventSelection | AdmissionsState['match']>('admissions_selection', {
    actor,
    scope: selection.scope,
    selected_event: selection.scope === 'cohorts' ? null : selection.eventId,
    selected_applicant: selection.scope === 'result' ? selection.applicantId : null,
  });
}

export async function writeAdmissions(actor: string, request: z.infer<typeof admissionsRequest>) {
  const { action } = request;
  if (action === 'search') return readAdmissions(actor, request.eventId, request.identity);
  let input: Record<string, unknown> = request;
  if (action === 'applicant') {
    input = {
      cohortId: request.cohortId,
      position: request.position,
      ...hashes(request),
      nameCiphertext: encryptIdentity('name', request.name),
      emailCiphertext: encryptIdentity('email', request.email),
    };
  }
  if (action === 'results') {
    const rows = request.rows.map((row) => ({ ...hashes(row), status: row.status }));
    if (new Set(rows.map((row) => row.nameHash + row.emailHash)).size !== rows.length) {
      return { outcome: 'conflict' };
    }
    input = { eventId: request.eventId, rows };
  }
  return rpc<AdmissionsWriteResult>('admissions_write', { actor, operation: action, input });
}
