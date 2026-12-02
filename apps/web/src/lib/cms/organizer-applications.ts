import 'server-only';
import { createHash } from 'node:crypto';

import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { z } from 'zod';

import { decryptIdentity, encryptIdentity } from './identity';
import type { OrganizerApplication, OrganizerApplicationDashboard } from './organizer-application-contract';
import { readSheetColumns, sheetSource } from './sheets';
import { rpc } from './supabase';

dayjs.extend(utc);
dayjs.extend(timezone);

const sourceSchema = sheetSource.strict().extend({
  timeZone: z.string().trim().min(1).max(80),
  timestampHeader: z.string().trim().min(1),
  nameHeader: z.string().trim().min(1),
  positionHeader: z.string().trim().min(1),
});

export function organizerApplicationSource() {
  const raw = process.env.DND_ORGANIZER_APPLICATION_SOURCE;
  if (!raw) return null;
  const source = sourceSchema.parse(JSON.parse(raw));
  const key = createHash('sha256').update(JSON.stringify(source)).digest('hex');
  return { ...source, key };
}

type Source = NonNullable<ReturnType<typeof organizerApplicationSource>>;

const sheetEpoch = Date.UTC(1899, 11, 30);
const dayMs = 24 * 60 * 60 * 1000;
const earliestTimestamp = (Date.UTC(2000, 0, 1) - sheetEpoch) / dayMs;
const latestTimestamp = (Date.UTC(2200, 0, 1) - sheetEpoch) / dayMs;

export function parseOrganizerApplicationRows(columns: unknown[][][], timeZone: string): OrganizerApplication[] {
  const [timestamps = [], names = [], positions = []] = columns;
  return Array.from({ length: Math.max(timestamps.length, names.length, positions.length) }).flatMap((_, index) => {
    const timestamp = timestamps[index]?.[0];
    const name = checkedText(names[index]?.[0]);
    const position = checkedText(positions[index]?.[0]);
    if ((timestamp == null || timestamp === '') && !name && !position) return [];
    if (
      typeof timestamp !== 'number' ||
      !Number.isFinite(timestamp) ||
      timestamp < earliestTimestamp ||
      timestamp >= latestTimestamp
    ) {
      throw new Error('Invalid submission timestamp');
    }
    const localTime = new Date(sheetEpoch + Math.round(timestamp * dayMs)).toISOString().slice(0, -1);
    return [{ row: index + 2, submittedAt: dayjs.tz(localTime, timeZone).toISOString(), name, position }];
  });
}

function checkedText(value: unknown) {
  if (value == null || value === '') return null;
  const checked = z.string().trim().normalize().max(160).parse(value);
  return checked || null;
}

async function collect(source: Source) {
  const columns = await readSheetColumns(source, [source.timestampHeader, source.nameHeader, source.positionHeader]);
  return parseOrganizerApplicationRows(columns, source.timeZone).map(({ name, ...row }) => ({
    ...row,
    nameCiphertext: name ? encryptIdentity('organizer-applicant-name', name) : null,
  }));
}

export async function syncOrganizerApplications(source: Source, slot: string) {
  const save = (observation: Awaited<ReturnType<typeof collect>> | null) =>
    rpc<boolean>('save_organizer_application_snapshot', { source: source.key, slot, observation });

  try {
    return (await save(await collect(source))) ? 'saved' : 'idle';
  } catch {
    await save(null);
    return 'unavailable';
  }
}

type Snapshot = Omit<OrganizerApplicationDashboard, 'configured' | 'rows'> & {
  rows: (Omit<OrganizerApplication, 'name'> & { nameCiphertext: string | null })[];
};

export async function readOrganizerApplications(actor: string, page: number): Promise<OrganizerApplicationDashboard> {
  const source = organizerApplicationSource();
  const snapshot = source
    ? await rpc<Snapshot | null>('read_organizer_application_dashboard', { actor, source: source.key, page })
    : null;
  if (!snapshot) {
    return {
      configured: Boolean(source),
      attemptedSlot: null,
      attemptedAt: null,
      successfulSlot: null,
      syncedAt: null,
      total: 0,
      positions: [],
      rows: [],
    };
  }
  const rows = snapshot.rows.map(({ nameCiphertext, ...row }) => ({
    ...row,
    name: nameCiphertext ? decryptIdentity('organizer-applicant-name', nameCiphertext) : null,
  }));
  return { ...snapshot, configured: true, rows };
}
