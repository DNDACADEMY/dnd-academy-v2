import { type ContentRecord, detailKinds, organizerPositions, reviewPositions } from '@/lib/cms/content-contract';

import { activityLabels } from './content-panel-labels';
import ReviewProjectPicker from './review-project-picker';

import styles from './styles.module.scss';

const detailLabels = {
  now: '현재 경력',
  previous: '이전 경력',
  role: 'DND에서 맡은 역할',
  recommendation: 'DND를 추천하는 이유',
  interests: '관심사',
  share: '나누고 싶은 이야기',
};

function Description({ initial, required = false }: { initial?: ContentRecord; required?: boolean }) {
  return (
    <label>
      {required ? '본문' : '소개'}{' '}
      <textarea name="description" required={required} defaultValue={initial?.description} />
    </label>
  );
}

function Cohort({
  initial,
  required = false,
  defaultCohort,
}: {
  initial?: ContentRecord;
  required?: boolean;
  defaultCohort?: number;
}) {
  return (
    <label>
      기수{' '}
      <input
        name="cohort"
        type="number"
        min="1"
        required={required}
        defaultValue={initial?.cohort ?? defaultCohort ?? ''}
      />
    </label>
  );
}

function Position({ initial, options }: { initial?: ContentRecord; options: readonly string[] }) {
  return (
    <label>
      직군{' '}
      <select name="position" defaultValue={initial?.position}>
        {options.map((position) => (
          <option key={position}>{position}</option>
        ))}
      </select>
    </label>
  );
}

export function ProjectFields({ initial, defaultCohort }: { initial?: ContentRecord; defaultCohort?: number }) {
  return (
    <>
      <label>
        제목 <input name="title" required maxLength={300} defaultValue={initial?.title} />
      </label>
      <Description initial={initial} />
      <Cohort initial={initial} defaultCohort={defaultCohort} required />
    </>
  );
}

export function OrganizerFields({ initial }: { initial?: ContentRecord }) {
  return (
    <>
      <label>
        활동 상태
        <select name="activityStatus" defaultValue={initial?.isArchived ? 'former' : 'active'}>
          <option value="active">{activityLabels.active}</option>
          <option value="former">{activityLabels.former}</option>
        </select>
        <small>게시하면 선택한 활동 상태에 따라 공개 목록의 표시 위치가 바뀝니다.</small>
      </label>
      <Description initial={initial} />
      <Position initial={initial} options={organizerPositions} />
      <div className={styles.grid}>
        <label>
          필명 <input name="author" defaultValue={initial?.author} />
        </label>
        <label>
          MBTI <input name="mbti" defaultValue={initial?.mbti} />
        </label>
        <label>
          이모지 <input name="emoji" defaultValue={initial?.emoji ?? ''} />
        </label>
      </div>
      <details>
        <summary>경력과 인터뷰</summary>
        {detailKinds.map((kind) => (
          <label key={kind}>
            {detailLabels[kind]}
            <textarea
              name={`detail-${kind}`}
              defaultValue={initial?.details
                ?.filter((detail) => detail.kind === kind)
                .map((detail) => detail.body)
                .join('\n')}
            />
          </label>
        ))}
      </details>
    </>
  );
}

export function ReviewFields({
  initial,
  defaultCohort,
  projectId,
  onProjectChange,
}: {
  initial?: ContentRecord;
  defaultCohort?: number;
  projectId: number | null;
  onProjectChange: (id: number | null) => void;
}) {
  return (
    <>
      <Description initial={initial} required />
      <Cohort initial={initial} defaultCohort={defaultCohort} />
      <Position initial={initial} options={reviewPositions} />
      <ReviewProjectPicker value={projectId} fallback={initial?.originalProjectName} onChange={onProjectChange} />
      <label hidden={projectId !== null}>
        기록용 프로젝트 이름 (선택)
        <input name="originalProjectName" maxLength={160} defaultValue={initial?.originalProjectName} />
      </label>
    </>
  );
}
