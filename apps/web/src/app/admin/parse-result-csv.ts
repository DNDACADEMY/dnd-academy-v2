import { positions, statuses } from '@/lib/cms/admissions-contract';

function parseCsvRows(text: string, label: string) {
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
  if (quoted || rows.some((row) => row.length !== 3)) throw new Error(`${label} CSV의 열을 확인해 주세요.`);
  return rows;
}

export function parseResultCsv(text: string) {
  const rows = parseCsvRows(text, '결과');
  const [header, ...afterHeader] = rows;
  const records = header?.join(',') === 'name,email,status' ? afterHeader : rows;
  if (!records.length || records.length > 1000) throw new Error('결과 CSV는 1~1,000행까지 입력할 수 있습니다.');
  return records.map(([name, email, value]) => {
    const status = statuses.find((candidate) => candidate === value);
    if (!status) throw new Error('결과 CSV의 상태를 확인해 주세요.');
    return { name, email, status };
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
