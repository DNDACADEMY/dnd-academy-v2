import { expect, it } from 'vitest';

import { parseInternalApplicantCsv } from './parse-internal-csv';

it('구글 폼 내부지원자 CSV(줄바꿈 포함 헤더)를 직군·OT·메모까지 파싱한다', () => {
  const csv = [
    '타임스탬프,이메일 주소,1. 이름,2. 연락처 (ex : 010-1234-5678),3. 기존 참가 기수 (ex. 14기),4. 직군,5. (개발자의 경우) 16기 참가 희망 포지션,"✅ 최종 합격 시 OT 참가 여부 조사',
    '',
    'OT 일시 : 26.12.26일 토요일",문의사항/건의사항/요청사항 등이 있는 경우 편하게 말씀주세요. :)',
    '2026. 11. 27 오전 11:32:24,osoohynn@gmail.com,권수현,010-2937-6638,14기,개발자,백엔드,참여,',
    '2026. 11. 27 오후 12:44:16,hojin5353@gmail.com,김호진,01058512831,13기,개발자,웹 프론트엔드,참여,',
    '2026. 11. 30 오후 1:02:47,jaimy03050417@gmail.com,이성민,01047413627,15기,디자이너,,불참,개인 사정',
  ].join('\r\n');

  expect(parseInternalApplicantCsv(csv)).toEqual([
    { name: '권수현', email: 'osoohynn@gmail.com', position: 'BACKEND', otStatus: 'ATTENDING', memo: '14기 기존 참가' },
    {
      name: '김호진',
      email: 'hojin5353@gmail.com',
      position: 'FRONTEND',
      otStatus: 'ATTENDING',
      memo: '13기 기존 참가',
    },
    {
      name: '이성민',
      email: 'jaimy03050417@gmail.com',
      position: 'DESIGNER',
      otStatus: 'ABSENT',
      memo: '15기 기존 참가 · 개인 사정',
    },
  ]);
});

it('간단한 3열 CSV(이름,이메일,직군)도 파싱한다', () => {
  const csv = '\uFEFF이름,이메일,직군\n박내부,park@example.test,iOS\n';
  expect(parseInternalApplicantCsv(csv)).toEqual([
    { name: '박내부', email: 'park@example.test', position: 'IOS', otStatus: 'PENDING', memo: '' },
  ]);
});
