import { describe, expect, it } from 'vitest';

import { escapeSlackNoticeMrkdwn, formatSlackNotice } from './slack-notice-contract';

describe('escapeSlackNoticeMrkdwn', () => {
  it('converts markdown **bold** and inserts zero-width boundary before Korean particles', () => {
    expect(escapeSlackNoticeMrkdwn('안녕하세요, **DND 16기 운영진**입니다 👋')).toBe(
      '안녕하세요, *DND 16기 운영진*\u200B입니다 👋',
    );
    expect(escapeSlackNoticeMrkdwn('안녕하세요, *DND 16기 운영진*입니다 👋')).toBe(
      '안녕하세요, *DND 16기 운영진*\u200B입니다 👋',
    );
  });

  it('preserves line-start blockquotes while escaping other angle brackets', () => {
    expect(escapeSlackNoticeMrkdwn('> 📅 **DND 16기 활동 시작일 : 1월 4일(월)**')).toBe(
      '> 📅 *DND 16기 활동 시작일 : 1월 4일(월)*',
    );
    expect(escapeSlackNoticeMrkdwn('1 < 2 && 3 > 2')).toBe('1 &lt; 2 &amp;&amp; 3 &gt; 2');
  });

  it('does not alter inline code, fenced code blocks, or spaced arithmetic asterisks', () => {
    expect(escapeSlackNoticeMrkdwn('` **keep** ` 및 2 * 3 * 4')).toBe('` **keep** ` 및 2 * 3 * 4');
    expect(escapeSlackNoticeMrkdwn('```\n**code**\n```')).toBe('```\n**code**\n```');
  });

  it('preserves Slack user and broadcast mentions', () => {
    expect(escapeSlackNoticeMrkdwn('@channel 문의 <@U07L723NNSC> **확인**해주세요')).toBe(
      '<!channel> 문의 <@U07L723NNSC> *확인*\u200B해주세요',
    );
    expect(formatSlackNotice(16, 1, '**오리엔테이션** 안내', '본문')).toBe('*오리엔테이션* 안내\n\n본문');
    expect(formatSlackNotice(16, undefined, '**새해 인사**', '본문')).toBe('*새해 인사*\n\n본문');
  });
});
