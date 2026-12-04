'use client';

import { useRef, useState } from 'react';

import type { ContentKind, ContentRecord, ContentSummary } from '@/lib/cms/content-contract';

import ContentEditor from './content-editor';
import { ContentLibrary, type ListFilters, type ListPosition } from './content-library';

const initialFilters: ListFilters = { query: '', status: '', activity: '', cohort: '', page: 1 };

export default function ContentPanel({
  kind,
  rows,
  initial,
  create,
  submissionLinks,
  cohortNumber,
}: {
  kind: ContentKind;
  rows: ContentSummary[];
  initial?: ContentRecord;
  create: boolean;
  submissionLinks: boolean;
  cohortNumber?: number;
}) {
  const [filters, setFilters] = useState({
    ...initialFilters,
    cohort: cohortNumber && kind !== 'organizer' ? String(cohortNumber) : '',
  });
  const returnPositionRef = useRef<ListPosition>(null);

  if (initial || create) {
    return (
      <ContentEditor
        key={`${kind}:${initial?.id ?? 'new'}`}
        kind={kind}
        initial={initial}
        submissionLinks={submissionLinks}
        cohortNumber={cohortNumber}
      />
    );
  }

  return (
    <ContentLibrary
      kind={kind}
      cohortNumber={cohortNumber}
      rows={rows}
      filters={filters}
      onFiltersChange={setFilters}
      returnPositionRef={returnPositionRef}
    />
  );
}
