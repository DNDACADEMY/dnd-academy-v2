import type { positions } from '@/lib/cms/admissions-contract';
import type { OtStatus } from '@/lib/cms/onboarding-contract';

export type ParsedInternalApplicant = {
  name: string;
  email: string;
  position: (typeof positions)[number];
  otStatus: OtStatus;
  memo: string;
};

function parseFlexibleCsv(text: string): string[][] {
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
        if (line.some((cell) => cell.trim().length > 0)) rows.push(line);
        line = [];
      }
    } else if (char === '"' && !field && !afterQuote) {
      quoted = true;
    } else {
      if (afterQuote || char === '"') throw new Error('내부 지원자 CSV의 따옴표를 확인해 주세요.');
      field += char;
    }
  }
  if (quoted || rows.length < 2) throw new Error('내부 지원자 CSV 형식을 확인해 주세요.');
  return rows;
}

function resolvePosition(trackRaw: string, detailRaw: string): (typeof positions)[number] | null {
  const combined = `${detailRaw} ${trackRaw}`.trim().toLowerCase();
  if (!combined) return null;
  if (combined.includes('디자이') || combined.includes('디자인') || combined.includes('designer')) return 'DESIGNER';
  if (combined.includes('백엔드') || combined.includes('backend') || combined.includes('서버')) return 'BACKEND';
  if (combined.includes('프론트') || combined.includes('frontend') || combined.includes('웹')) return 'FRONTEND';
  if (combined.includes('안드로이드') || combined.includes('android')) return 'ANDROID';
  if (combined.includes('ios') || combined.includes('아이오에스')) return 'IOS';
  return null;
}

function resolveOtStatus(raw: string): OtStatus {
  const value = raw.trim().toLowerCase();
  if (!value) return 'PENDING';
  if (value.includes('불참') || value === 'x' || value === 'absent') return 'ABSENT';
  if (value.includes('늦참') || value === 'late') return 'LATE';
  if (value.includes('참여') || value.includes('참석') || value === 'o' || value === 'attending') return 'ATTENDING';
  return 'PENDING';
}

export function parseInternalApplicantCsv(text: string): ParsedInternalApplicant[] {
  const rows = parseFlexibleCsv(text);
  const [header, ...records] = rows;
  const normalizedHeaders = header.map((cell) => cell.trim().toLowerCase());

  const nameIndex = normalizedHeaders.findIndex((h) => h.includes('이름') || h === 'name');
  const emailIndex = normalizedHeaders.findIndex((h) => h.includes('이메일') || h.includes('메일') || h === 'email');
  const trackIndex = normalizedHeaders.findIndex((h) => h.includes('직군') || h === 'position');
  const detailPositionIndex = normalizedHeaders.findIndex((h) => h.includes('포지션'));
  const cohortIndex = normalizedHeaders.findIndex((h) => h.includes('기존 참가 기수') || h.includes('기수'));
  const otIndex = normalizedHeaders.findIndex((h) => h.includes('ot'));
  const noteIndex = normalizedHeaders.findIndex((h) => h.includes('문의') || h.includes('비고') || h === 'memo');

  if (nameIndex < 0 || emailIndex < 0 || (trackIndex < 0 && detailPositionIndex < 0)) {
    throw new Error('내부 지원자 CSV에서 이름·이메일·직군 열을 찾지 못했습니다.');
  }
  if (!records.length || records.length > 200) {
    throw new Error('내부 지원자 CSV는 1~200행까지 입력할 수 있습니다.');
  }

  return records.map((row, index) => {
    const name = (row[nameIndex] ?? '').trim();
    const email = (row[emailIndex] ?? '').trim();
    const track = trackIndex >= 0 ? (row[trackIndex] ?? '').trim() : '';
    const detail = detailPositionIndex >= 0 ? (row[detailPositionIndex] ?? '').trim() : '';
    const position = resolvePosition(track, detail);
    if (!name || !email) {
      throw new Error(`${index + 1}행의 이름 또는 이메일이 비어 있습니다.`);
    }
    if (!position) {
      throw new Error(`${index + 1}행(${name})의 직군을 판별할 수 없습니다.`);
    }
    const otStatus = otIndex >= 0 ? resolveOtStatus(row[otIndex] ?? '') : 'PENDING';
    const prevCohort = cohortIndex >= 0 ? (row[cohortIndex] ?? '').trim() : '';
    const note = noteIndex >= 0 ? (row[noteIndex] ?? '').trim() : '';
    const memoParts = [prevCohort ? `${prevCohort} 기존 참가` : '', note].filter(Boolean);
    return { name, email, position, otStatus, memo: memoParts.join(' · ') };
  });
}
