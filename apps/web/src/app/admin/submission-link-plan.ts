import type { SubmissionLink, SubmissionTeam } from '@/lib/cms/submission-contract';

type ExistingLink = Pick<SubmissionLink, 'teamId' | 'memberId' | 'kind' | 'state'>;
type IssuedTargets = { project: boolean; members: Set<string> };

export function planMissingTeamLinks(teams: SubmissionTeam[], links: ExistingLink[]) {
  const issuedByTeam = new Map<string, IssuedTargets>();
  for (const { teamId, memberId, kind, state } of links) {
    if (teamId === null || state === 'revoked' || state === 'rejected') continue;
    let issued = issuedByTeam.get(teamId);
    if (!issued) {
      issued = { project: false, members: new Set() };
      issuedByTeam.set(teamId, issued);
    }
    if (kind === 'project') issued.project = true;
    if (memberId !== null) issued.members.add(memberId);
  }

  return teams.map((owner) => {
    const issued = issuedByTeam.get(owner.id);
    return { owner, project: !issued?.project, members: owner.members.filter(({ id }) => !issued?.members.has(id)) };
  });
}
