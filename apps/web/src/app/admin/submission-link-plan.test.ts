import { expect, it } from 'vitest';

import { planMissingTeamLinks } from './submission-link-plan';

const first = {
  id: 'team-a',
  number: 1,
  projectId: null,
  members: [
    { id: 'member-a', name: 'A', position: '디자인' },
    { id: 'member-b', name: 'B', position: '백엔드' },
  ],
};
const second = {
  id: 'team-b',
  number: 2,
  projectId: 42,
  members: [{ id: 'member-c', name: 'C', position: '프론트엔드' }],
};

it('keeps issuance order and skips only targets with a surviving link in their own team', () => {
  expect(
    planMissingTeamLinks(
      [first, second],
      [
        { teamId: first.id, memberId: null, kind: 'project', state: 'expired' },
        { teamId: first.id, memberId: first.members[0].id, kind: 'review', state: 'revoked' },
        { teamId: first.id, memberId: first.members[1].id, kind: 'review', state: 'published' },
        { teamId: second.id, memberId: null, kind: 'project', state: 'rejected' },
        { teamId: 'different-team', memberId: second.members[0].id, kind: 'review', state: 'issued' },
        { teamId: null, memberId: null, kind: 'organizer', state: 'issued' },
      ],
    ),
  ).toEqual([
    { owner: first, project: false, members: [first.members[0]] },
    { owner: second, project: true, members: [second.members[0]] },
  ]);
});
