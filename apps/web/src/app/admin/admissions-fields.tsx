import type { AdmissionsState, positions } from '@/lib/cms/admissions-contract';

export const positionLabels: Record<(typeof positions)[number], string> = {
  FRONTEND: '프론트엔드',
  BACKEND: '백엔드',
  ANDROID: '안드로이드',
  IOS: 'iOS',
  DESIGNER: '디자인',
};
export function AdmissionIdentityFields() {
  return (
    <>
      <label>
        이름 <input name="name" required maxLength={160} autoComplete="off" />
      </label>
      <label>
        지원 이메일 <input name="email" type="email" required maxLength={254} autoComplete="off" />
      </label>
    </>
  );
}

export function CohortOptions({ cohorts }: { cohorts: AdmissionsState['cohorts'] }) {
  return cohorts.map(({ id, ordinal }) => (
    <option key={id} value={id}>
      {ordinal}기
    </option>
  ));
}
