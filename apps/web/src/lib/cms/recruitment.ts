import 'server-only';
import type { PublicRecruitment, RecruitmentControls, RecruitmentInput } from './recruitment-contract';
import { rpc } from './supabase';

export const readRecruitmentControls = () => rpc<RecruitmentControls | null>('recruitment_controls_data');

export function writeRecruitmentControls(actor: string, version: number | null, input: RecruitmentInput) {
  return rpc<RecruitmentControls>('write_recruitment_controls', { actor, expected_version: version, input });
}

export async function readPublicRecruitment(): Promise<PublicRecruitment | null> {
  const controls = process.env.DND_SUPABASE_URL ? await readRecruitmentControls() : null;
  if (!controls) return null;
  const { version: _version, cohortId: _cohortId, ...settings } = controls;
  if (!['auto', 'open'].includes(settings.applicationMode)) {
    settings.developerUrl = null;
    settings.designerUrl = null;
  }
  return settings;
}
