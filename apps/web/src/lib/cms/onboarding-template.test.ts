import { expect, it } from 'vitest';

import { defaultOnboardingSettings, renderOnboardingTemplate } from './onboarding-template';

it('소제목·목록·강조·마크다운 링크·일반 URL을 깔끔한 HTML 메일로 변환하고 XSS 및 javascript 링크를 차단한다', () => {
  const source = [
    '안녕하세요. **DND {{기수}}** {{이름}}님!',
    '',
    '### {{기수}} 일정 안내',
    '- 7/4(토) OT (오프라인)',
    '- 7/6(월) 활동 시작',
    '',
    '슬랙 참여: [슬랙 참여하기 클릭!]({{슬랙초대링크}})',
    '위치: https://naver.me/xDJuzUCI',
    '위험 링크: [클릭](javascript:alert(1))',
  ].join('\n');

  const rendered = renderOnboardingTemplate(source, {
    name: '<script>김지원</script>',
    position: '디자인',
    cohort: '16기',
    slackInviteUrl: 'https://join.slack.com/t/dnd/shared_invite/abc',
  });

  expect(rendered.html).toContain('<strong>DND 16기</strong>');
  expect(rendered.html).toContain('&lt;script&gt;김지원&lt;/script&gt;');
  expect(rendered.html).not.toContain('<script>');
  expect(rendered.html).toContain('<h3');
  expect(rendered.html).toContain('16기 일정 안내</h3>');
  expect(rendered.html).toContain('<ul');
  expect(rendered.html).toContain('<li>7/4(토) OT (오프라인)</li>');
  expect(rendered.html).toContain('href="https://join.slack.com/t/dnd/shared_invite/abc"');
  expect(rendered.html).toContain('>슬랙 참여하기 클릭!</a>');
  expect(rendered.html).toContain('href="https://naver.me/xDJuzUCI"');
  expect(rendered.html).not.toContain('javascript:alert');

  expect(rendered.text).toContain('슬랙 참여하기 클릭! (https://join.slack.com/t/dnd/shared_invite/abc)');
  expect(rendered.text).not.toContain('**');
  expect(rendered.text).not.toContain('###');
});

it('대괄호 마크다운 링크 [[ 라벨 ]](url)을 [ 라벨 ] 클릭 링크로 렌더링한다', () => {
  const rendered = renderOnboardingTemplate(
    '1️⃣ **DND 커뮤니티 슬랙 참여:** [[ 슬랙 참여하기 클릭! ]]({{슬랙초대링크}})',
    {
      name: '김지원',
      position: '디자인',
      cohort: '16기',
      slackInviteUrl: 'https://join.slack.com/t/dnd/shared_invite/abc',
    },
  );

  expect(rendered.html).toContain('href="https://join.slack.com/t/dnd/shared_invite/abc"');
  expect(rendered.html).toContain('>[ 슬랙 참여하기 클릭! ]</a>');
  expect(rendered.text).toContain('[ 슬랙 참여하기 클릭! ] (https://join.slack.com/t/dnd/shared_invite/abc)');
});

it('기본 템플릿에 DND 합격 메일 구조와 이모지·16기 일정·슬랙 초대 링크 변수가 포함된다', () => {
  const defaults = defaultOnboardingSettings(16);
  expect(defaults.initialPassSubject).toContain('{{기수}}');
  expect(defaults.initialPassBody).toContain('1️⃣');
  expect(defaults.initialPassBody).toContain('2️⃣ 🗓️');
  expect(defaults.initialPassBody).toContain('3️⃣ 🎉');
  expect(defaults.initialPassBody).toContain('[[ 슬랙 참여하기 클릭! ]]({{슬랙초대링크}})');
  expect(defaults.initialPassBody).toContain('OT 안내');
  expect(defaults.waitlistNoticeSubject).toContain('예비 합격');
  expect(defaults.waitlistNoticeBody).toContain('{{예비순위}}');
  expect(defaults.waitlistPromotedBody).toContain('[[ 슬랙 참여하기 클릭! ]]({{슬랙초대링크}})');

  const waitlistRendered = renderOnboardingTemplate('{{이름}}님 ({{예비순위}})', {
    name: '박선린',
    position: 'iOS',
    cohort: '16기',
    slackInviteUrl: '',
    waitlistRank: 1,
  });
  expect(waitlistRendered.text).toBe('박선린님 (예비 1순위)');
});
