import type { ContentKind, ContentSummary } from '@/lib/cms/content-contract';

import styles from './styles.module.scss';

export const contentNames: Record<ContentKind, string> = { project: '프로젝트', organizer: '운영진', review: '후기' };
export const activityLabels = { active: '현재 운영진', former: '전 운영진' };

export function isPublic(row: ContentSummary) {
  return row.liveRevisionId != null || row.state === 'published';
}

function publication(row: ContentSummary) {
  if (row.state === 'draft') return row.liveRevisionId != null ? '수정 초안' : '초안';
  return row.state === 'published' ? '공개 중' : '비공개';
}

export function Publication({ row }: { row: ContentSummary }) {
  return (
    <span
      className={styles.pill}
      data-tone={row.state === 'published' ? 'success' : row.state === 'draft' ? 'warning' : 'neutral'}
    >
      {publication(row)}
    </span>
  );
}
