import { expect, it } from 'vitest';

import { parseApplicantCsv, parseResultCsv } from './parse-result-csv';

it('지원자 CSV 헤더와 직군 값을 파싱하고 공백을 정리한다', () => {
  const rows = parseApplicantCsv('\uFEFFname,email,position\r\n 김지원 , test@example.com , designer \r\n');
  expect(rows).toEqual([{ name: '김지원', email: 'test@example.com', position: 'DESIGNER' }]);
});

it('허용되지 않은 지원 직군이 포함되면 오류를 던진다', () => {
  expect(() => parseApplicantCsv('name,email,position\n김지원,test@example.com,PM\n')).toThrow(
    '지원자 CSV의 지원 직군을 확인해 주세요.',
  );
});

it('결과 CSV를 기존 형식대로 파싱하고 공백과 대소문자를 정리한다', () => {
  const rows = parseResultCsv('\uFEFFname,email,status\r\n 김지원 , test@example.com , passed \r\n');
  expect(rows).toEqual([{ name: '김지원', email: 'test@example.com', status: 'PASSED' }]);
});

it('한글 양식 결과 CSV(예비순위 열 포함)도 파싱한다', () => {
  const rows = parseResultCsv(
    '\uFEFF이름,이메일,결과,예비순위\r\n김합격,pass@example.com,합격,\r\n이예비,wait@example.com,예비합격,1\r\n박불합,fail@example.com,불합격,\r\n',
  );
  expect(rows).toEqual([
    { name: '김합격', email: 'pass@example.com', status: 'PASSED', waitlistRank: null },
    { name: '이예비', email: 'wait@example.com', status: 'WAITLISTED', waitlistRank: 1 },
    { name: '박불합', email: 'fail@example.com', status: 'FAILED', waitlistRank: null },
  ]);
});

it('예비순위가 양의 정수가 아니면 오류를 던진다', () => {
  expect(() => parseResultCsv('이름,이메일,결과,예비순위\n이예비,wait@example.com,예비합격,abc\n')).toThrow(
    '결과 CSV의 예비순위를 확인해 주세요.',
  );
});
