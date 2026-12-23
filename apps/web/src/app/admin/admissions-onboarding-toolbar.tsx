import type { AdmissionsState } from '@/lib/cms/admissions-contract';
import type { EmailTemplateKind } from '@/lib/cms/onboarding-contract';

import { type StageFilter, templateKindShortLabels, type TrackFilter } from './admissions-onboarding-shared';

import styles from './styles.module.scss';

export type OnboardingDrawer = 'sync' | 'settings' | 'slack-dm' | 'add-internal' | null;

export function AdmissionsOnboardingToolbar({
  trackFilter,
  stageFilter,
  query,
  activeDrawer,
  busy,
  slackConfigured,
  mailConfigured,
  bulkTemplateKind,
  checkedEligibleCount,
  unsentCount,
  bulkTargetCount,
  onTrackFilterChange,
  onStageFilterChange,
  onQueryChange,
  onToggleDrawer,
  onSyncSlack,
  onBulkTemplateChange,
  onSendBulkEmails,
}: {
  trackFilter: TrackFilter;
  stageFilter: StageFilter;
  query: string;
  activeDrawer: OnboardingDrawer;
  busy: boolean;
  slackConfigured: boolean;
  mailConfigured: boolean;
  bulkTemplateKind: EmailTemplateKind;
  checkedEligibleCount: number;
  unsentCount: number;
  bulkTargetCount: number;
  onTrackFilterChange: (value: TrackFilter) => void;
  onStageFilterChange: (value: StageFilter) => void;
  onQueryChange: (value: string) => void;
  onToggleDrawer: (drawer: Exclude<OnboardingDrawer, null>) => void;
  onSyncSlack: () => void;
  onBulkTemplateChange: (value: EmailTemplateKind) => void;
  onSendBulkEmails: () => void;
}) {
  return (
    <section className={`${styles.card} ${styles.onboardingToolbar}`} aria-label="온보딩 도구">
      <div className={styles.onboardingToolbarRow}>
        <div className={styles.onboardingFilterGroup}>
          <select
            aria-label="직군 필터"
            value={trackFilter}
            onChange={(event) => onTrackFilterChange(event.target.value as TrackFilter)}
          >
            <option value="ALL">전체 직군</option>
            <option value="DEV">개발 전체</option>
            <option value="APP">APP (Android·iOS)</option>
            <option value="BACKEND">백엔드</option>
            <option value="FRONTEND">프론트엔드</option>
            <option value="DESIGNER">디자인</option>
          </select>
          <select
            aria-label="상태 구역 필터"
            value={stageFilter}
            onChange={(event) => onStageFilterChange(event.target.value as StageFilter)}
          >
            <option value="ALL">전체 구역</option>
            <option value="CONFIRMED">확정 합류자만</option>
            <option value="INTERNAL">내부 지원자만</option>
            <option value="WAITLIST">예비자만</option>
            <option value="WITHDRAWN">포기자만</option>
          </select>
          <input
            type="search"
            aria-label="온보딩 인원 검색"
            className={styles.onboardingSearch}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="이름·이메일·비고 검색"
          />
        </div>

        <div className={styles.buttons}>
          <button type="button" className={styles.secondary} onClick={() => onToggleDrawer('sync')}>
            발표 결과 불러오기
          </button>
          <button type="button" className={styles.secondary} disabled={busy || !slackConfigured} onClick={onSyncSlack}>
            슬랙 입장 동기화
          </button>
          <button type="button" className={styles.secondary} onClick={() => onToggleDrawer('slack-dm')}>
            {activeDrawer === 'slack-dm' ? '디디 DM 닫기' : '디디 DM 발송'}
          </button>
          <button type="button" className={styles.secondary} onClick={() => onToggleDrawer('settings')}>
            {activeDrawer === 'settings' ? '메일 · 슬랙 설정 닫기' : '메일 · 슬랙 설정'}
          </button>
          <button type="button" className={styles.secondary} onClick={() => onToggleDrawer('add-internal')}>
            {activeDrawer === 'add-internal' ? '내부 지원자 닫기' : '+ 내부 지원자'}
          </button>
        </div>
      </div>

      <div className={styles.onboardingBulkBar}>
        <div className={styles.onboardingFilterGroup}>
          <select
            aria-label="일괄 발송 템플릿"
            value={bulkTemplateKind}
            onChange={(event) => onBulkTemplateChange(event.target.value as EmailTemplateKind)}
          >
            <option value="INITIAL_PASS">최초 합격 안내 메일</option>
            <option value="WAITLIST_NOTICE">예비 합격 안내 메일</option>
            <option value="WAITLIST_PROMOTED">예비 추합 안내 메일</option>
          </select>
          <span className={styles.muted}>
            {checkedEligibleCount
              ? `선택한 ${checkedEligibleCount}명 대상`
              : bulkTemplateKind === 'WAITLIST_NOTICE'
                ? `예비 미발송 대상자 ${unsentCount}명`
                : `미발송 대상자 ${unsentCount}명 (내부 지원자 자동 제외)`}
          </span>
        </div>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || !mailConfigured || !bulkTargetCount}
          onClick={() => {
            const kindLabel = templateKindShortLabels[bulkTemplateKind];
            const scopeLabel = checkedEligibleCount ? '선택한' : '미발송';
            if (!window.confirm(`${scopeLabel} ${kindLabel} 대상자 ${bulkTargetCount}명에게 메일을 발송할까요?`)) {
              return;
            }
            onSendBulkEmails();
          }}
        >
          {checkedEligibleCount
            ? `선택 메일 발송 (${checkedEligibleCount}명)`
            : `미발송 메일 일괄 발송 (${unsentCount}명)`}
        </button>
      </div>
    </section>
  );
}

export function AdmissionsOnboardingSyncPanel({
  events,
  selectedEventId,
  busy,
  onSelectEvent,
  onSync,
}: {
  events: AdmissionsState['events'];
  selectedEventId: number;
  busy: boolean;
  onSelectEvent: (eventId: number) => void;
  onSync: () => void;
}) {
  return (
    <section className={styles.card} aria-label="발표 결과 불러오기">
      <div className={styles.cardHeading}>
        <h2>발표 결과에서 불러오기</h2>
        <p>선택한 발표 이벤트의 합격자·예비자를 온보딩 보드로 가져옵니다. 이미 있는 인원의 상태·메모는 유지됩니다.</p>
      </div>
      <div className={styles.buttons}>
        <select
          aria-label="불러올 발표 이벤트"
          value={selectedEventId}
          disabled={busy || !events.length}
          onChange={(event) => onSelectEvent(Number(event.target.value))}
        >
          {!events.length && <option value={0}>발표 이벤트 없음</option>}
          {events.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button type="button" className={styles.primary} disabled={busy || !selectedEventId} onClick={onSync}>
          불러오기 실행
        </button>
      </div>
    </section>
  );
}
