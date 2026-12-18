import { positions } from '@/lib/cms/admissions-contract';
import type { OnboardingMemberItem, OtStatus } from '@/lib/cms/onboarding-contract';

import { positionLabels } from './admissions-fields';
import { parseInternalApplicantCsv } from './parse-internal-csv';

import styles from './styles.module.scss';

type Position = (typeof positions)[number];

export function AddInternalApplicantPanel({
  busy,
  onImportCsv,
  onAddSingle,
  onError,
  onClose,
}: {
  busy: boolean;
  onImportCsv: (
    rows: { name: string; email: string; position: Position; otStatus?: OtStatus; memo?: string }[],
  ) => Promise<void>;
  onAddSingle: (input: { name: string; email: string; position: Position; memo: string }) => Promise<void>;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  return (
    <section className={styles.card} aria-label="내부 지원자 추가">
      <div className={styles.cardHeading}>
        <h2>내부 지원자 등록 (CSV 일괄 · 개별)</h2>
        <p>
          내부 지원자는 즉시 합격(확정 합류)으로 등록되며 자동 합격 메일 발송 대상에서는 제외됩니다. 구글 폼 응답 CSV를
          그대로 올리거나 개별 입력할 수 있습니다.
        </p>
      </div>
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const file = new FormData(form).get('internalCsv');
          if (!(file instanceof File) || !file.size || file.size > 1024 * 1024) {
            onError('1 MiB 이하 내부 지원자 CSV 파일을 선택해 주세요.');
            return;
          }
          try {
            const rows = parseInternalApplicantCsv(await file.text());
            if (!window.confirm(`내부 지원자 ${rows.length}명을 일괄 등록할까요?`)) return;
            await onImportCsv(rows);
            form.reset();
            onClose();
          } catch (error) {
            onError(error instanceof Error ? error.message : '내부 지원자 CSV를 확인해 주세요.');
          }
        }}
      >
        <fieldset disabled={busy} className={styles.fields}>
          <label>
            내부 지원자 CSV 일괄 업로드 (구글 폼 응답 CSV 그대로 가능)
            <input type="file" name="internalCsv" accept=".csv,text/csv" required />
          </label>
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary}>
              내부 지원자 CSV 일괄 등록
            </button>
          </div>
        </fieldset>
      </form>
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const position = positions.find((value) => value === data.get('position'));
          if (!position) return;
          await onAddSingle({
            name: String(data.get('name')),
            email: String(data.get('email')),
            position,
            memo: String(data.get('memo') ?? ''),
          });
          form.reset();
          onClose();
        }}
      >
        <fieldset disabled={busy} className={styles.fields}>
          <div className={styles.grid}>
            <label>
              이름 <input name="name" required maxLength={160} />
            </label>
            <label>
              이메일 <input name="email" type="email" required maxLength={254} />
            </label>
            <label>
              직군{' '}
              <select name="position" defaultValue="BACKEND">
                {positions.map((pos) => (
                  <option key={pos} value={pos}>
                    {positionLabels[pos]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              비고 <input name="memo" maxLength={500} />
            </label>
          </div>
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary}>
              내부 지원자 등록
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

export function EditInternalApplicantPanel({
  member,
  busy,
  onSave,
  onClose,
}: {
  member: OnboardingMemberItem;
  busy: boolean;
  onSave: (input: { memberId: number; name: string; email: string; position: Position }) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <section className={styles.card} aria-label="내부 지원자 수정">
      <div className={styles.cardHeading}>
        <h2>내부 지원자 정보 수정</h2>
      </div>
      <form
        key={member.id}
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const position = positions.find((value) => value === data.get('position'));
          if (!position) return;
          await onSave({
            memberId: member.id,
            name: String(data.get('name')),
            email: String(data.get('email')),
            position,
          });
          onClose();
        }}
      >
        <fieldset disabled={busy} className={styles.fields}>
          <div className={styles.grid}>
            <label>
              이름 <input name="name" defaultValue={member.name} required maxLength={160} />
            </label>
            <label>
              이메일 <input name="email" type="email" defaultValue={member.email} required maxLength={254} />
            </label>
            <label>
              직군{' '}
              <select name="position" defaultValue={member.position}>
                {positions.map((pos) => (
                  <option key={pos} value={pos}>
                    {positionLabels[pos]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary}>
              수정 저장
            </button>
            <button type="button" className={styles.secondary} onClick={onClose}>
              취소
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
