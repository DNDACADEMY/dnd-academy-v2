import type { SlackMeetingMember } from '@/lib/cms/regular-meeting-contract';

export type MentionOption = {
  key: string;
  label: string;
  detail: string;
  insert: string;
};

export type MentionMatch = {
  start: number;
  end: number;
  query: string;
};

export const broadcastMentions: readonly MentionOption[] = [
  { key: 'channel', label: '@channel', detail: '채널 전체 알림', insert: '<!channel> ' },
  { key: 'here', label: '@here', detail: '현재 접속 멤버 알림', insert: '<!here> ' },
];

export function findMentionAtCursor(text: string, cursor: number): MentionMatch | null {
  const before = text.slice(0, cursor);
  const match = /(?:^|[\s([{"'•-])@([^\s@]{0,24})$/.exec(before);
  if (!match) return null;
  const query = match[1] ?? '';
  return { start: cursor - query.length - 1, end: cursor, query };
}

export function filterMentionOptions(
  query: string,
  members: readonly SlackMeetingMember[] | null | undefined,
  limit = 8,
): MentionOption[] {
  const normalized = query.trim().toLowerCase();
  const all: MentionOption[] = [
    ...broadcastMentions,
    ...(members ?? []).map((member) => ({
      key: member.id,
      label: member.name,
      detail: member.handle ? `@${member.handle}` : member.realName,
      insert: `<@${member.id}> `,
    })),
  ];
  if (!normalized) return all.slice(0, limit);
  return all
    .filter(
      (item) =>
        item.label.toLowerCase().includes(normalized) ||
        item.detail.toLowerCase().includes(normalized) ||
        item.key.toLowerCase().includes(normalized),
    )
    .slice(0, limit);
}

export function formatPreviewMentions(text: string, memberNames: ReadonlyMap<string, string>) {
  return text
    .replaceAll('<!channel>', '@channel')
    .replaceAll('<!here>', '@here')
    .replace(/<@([UW][A-Z0-9]{8,20})>/g, (raw, id: string) => {
      const name = memberNames.get(id);
      return name ? `@${name}` : raw;
    });
}
