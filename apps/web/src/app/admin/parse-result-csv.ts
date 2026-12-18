import { positions, statuses } from '@/lib/cms/admissions-contract';

function parseCsvRows(text: string, label: string, allowedWidths: number[] = [3]) {
  const rows: string[][] = [];
  let line: string[] = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  for (let index = 0; index <= source.length; index++) {
    const char = source[index] ?? '\n';
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        field += char;
      }
    } else if (char === ',' || char === '\n') {
      line.push(field);
      field = '';
      afterQuote = false;
      if (char === '\n') {
        if (line.some(Boolean)) rows.push(line);
        line = [];
      }
    } else if (char === '"' && !field && !afterQuote) {
      quoted = true;
    } else {
      if (afterQuote || char === '"') throw new Error(`${label} CSV의 따옴표를 확인해 주세요.`);
      field += char;
    }
  }
  const width = rows[0]?.length ?? 0;
  if (quoted || !rows.length || !allowedWidths.includes(width) || rows.some((row) => row.length !== width)) {
    throw new Error(`${label} CSV의 열을 확인해 주세요.`);
  }
  return rows;
}

const koreanStatusMap: Record<string, (typeof statuses)[number]> = {
  합격: 'PASSED',
  예비합격: 'WAITLISTED',
  '예비 합격': 'WAITLISTED',
  불합격: 'FAILED',
  미정: 'NONE',
};

function parseStatus(value: string) {
  const trimmed = value.trim();
  return koreanStatusMap[trimmed] ?? statuses.find((candidate) => candidate === trimmed.toUpperCase());
}

export function parseResultCsv(text: string) {
  const rows = parseCsvRows(text, '결과', [3, 4]);
  const [header, ...afterHeader] = rows;
  const headerKey = header.map((cell) => cell.trim()).join(',');
  const hasHeader =
    headerKey === 'name,email,status' || headerKey === '이름,이메일,결과' || headerKey === '이름,이메일,결과,예비순위';
  if (header.length === 4 && headerKey !== '이름,이메일,결과,예비순위') {
    throw new Error('결과 CSV의 열을 확인해 주세요.');
  }
  const records = hasHeader ? afterHeader : rows;
  if (!records.length || records.length > 1000) throw new Error('결과 CSV는 1~1,000행까지 입력할 수 있습니다.');
  const hasRankColumn = header.length === 4;
  return records.map(([name, email, value, rawRank]) => {
    const status = parseStatus(value);
    if (!status) throw new Error('결과 CSV의 상태를 확인해 주세요.');
    if (!hasRankColumn) return { name: name.trim(), email: email.trim(), status };
    const trimmedRank = (rawRank ?? '').trim();
    if (!trimmedRank || status !== 'WAITLISTED') {
      return { name: name.trim(), email: email.trim(), status, waitlistRank: null };
    }
    if (!/^[1-9]\d*$/.test(trimmedRank)) throw new Error('결과 CSV의 예비순위를 확인해 주세요.');
    const waitlistRank = Number(trimmedRank);
    if (!Number.isSafeInteger(waitlistRank) || waitlistRank > 1000) {
      throw new Error('결과 CSV의 예비순위를 확인해 주세요.');
    }
    return { name: name.trim(), email: email.trim(), status, waitlistRank };
  });
}

export function parseApplicantCsv(text: string) {
  const rows = parseCsvRows(text, '지원자');
  const [header, ...afterHeader] = rows;
  const records = header?.join(',') === 'name,email,position' ? afterHeader : rows;
  if (!records.length || records.length > 1000) throw new Error('지원자 CSV는 1~1,000행까지 입력할 수 있습니다.');
  return records.map(([name, email, value]) => {
    const position = positions.find((candidate) => candidate === value.trim().toUpperCase());
    if (!position) throw new Error('지원자 CSV의 지원 직군을 확인해 주세요.');
    return { name: name.trim(), email: email.trim(), position };
  });
}
