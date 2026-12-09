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

it('결과 CSV를 기존 형식대로 파싱한다', () => {
  const rows = parseResultCsv('name,email,status\n김지원,test@example.com,PASSED\n');
  expect(rows).toEqual([{ name: '김지원', email: 'test@example.com', status: 'PASSED' }]);
});
