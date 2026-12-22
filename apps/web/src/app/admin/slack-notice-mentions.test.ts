import { describe, expect, it } from 'vitest';

import { filterMentionOptions, findMentionAtCursor, formatPreviewMentions } from './slack-notice-mentions';

const members = [
  { id: 'U02529LTV3L', name: '[운영]이여진', handle: 'yeojin', realName: '이여진' },
  { id: 'U07L723NNSC', name: '[개발]김성호', handle: 'seongho', realName: '김성호' },
];

describe('slack-notice-mentions', () => {
  it('detects @ mention queries at cursor while ignoring email addresses', () => {
    expect(findMentionAtCursor('@ch', 3)).toEqual({ start: 0, end: 3, query: 'ch' });
    expect(findMentionAtCursor('문의: @김성', 7)).toEqual({ start: 4, end: 7, query: '김성' });
    expect(findMentionAtCursor('test@dnd.ac', 11)).toBeNull();
  });

  it('filters broadcast and workspace member mentions', () => {
    expect(filterMentionOptions('ch', members).map((item) => item.insert)).toEqual(['<!channel> ']);
    expect(filterMentionOptions('성호', members).map((item) => item.insert)).toEqual(['<@U07L723NNSC> ']);
  });

  it('renders readable names for mentions in preview text', () => {
    const names = new Map(members.map((member) => [member.id, member.name]));
    expect(formatPreviewMentions('<!channel> 문의 <@U07L723NNSC> <!here> <@UUNKNOWN1>', names)).toBe(
      '@channel 문의 @[개발]김성호 @here <@UUNKNOWN1>',
    );
  });
});
