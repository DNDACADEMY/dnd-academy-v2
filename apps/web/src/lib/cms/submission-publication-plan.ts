import { createHash } from 'node:crypto';

import { type ContentInput, type ContentRecord, contentRequest, detailKinds } from './content-contract';
import {
  type OrganizerProfileInput,
  type SubmissionReview,
  type Submission,
  organizerProfileDetails,
  organizerProfileFields,
  organizerProfileFrom,
} from './submission-contract';

export class SubmissionPlanError extends Error {
  constructor(readonly code: '40001' | '22023') {
    super(code);
  }
}

export type ReviewRow = {
  submission: Submission;
  base: ContentRecord | null;
  current: ContentRecord | null;
  editor: ContentRecord | null;
  archived: boolean | null;
};

const fields = {
  project: ['name', 'title', 'description', 'links', 'skills', 'thumbnailId', 'pdfId', 'images'],
  organizer: ['name', 'description', 'links', 'skills', 'thumbnailId'],
  review: ['name', 'description', 'links'],
} as const satisfies Record<Submission['kind'], readonly (keyof ContentInput)[]>;

const editableValue = (
  input: ContentInput | Submission['input'] | null,
  field: (typeof fields)[Submission['kind']][number],
) => {
  if (field === 'links') return (input?.links ?? []).filter(({ kind }) => kind !== 'email');
  if (field === 'images' || field === 'skills') return input?.[field] ?? [];
  if (field === 'thumbnailId' || field === 'pdfId') return input?.[field] ?? null;
  return input?.[field] ?? '';
};

const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function conflictsWithEdit(previous: unknown, requested: unknown, edited: unknown) {
  return !equal(previous, edited) && !equal(requested, edited);
}

export function describeReview(row: ReviewRow, input: ContentInput): SubmissionReview {
  const { submission } = row;
  const draft = { ...input, links: input.links.filter(({ kind }) => kind !== 'email') };
  return {
    submission,
    draft,
    changes: [
      ...fields[submission.kind].flatMap((field) => {
        const before = editableValue(row.current, field);
        const after = editableValue(draft, field);
        return equal(before, after) ? [] : [{ field, before, after }];
      }),
      ...organizerPublicationChanges(submission.kind, row.current, draft),
    ],
  };
}

function organizerPublicationChanges(
  kind: Submission['kind'],
  current: ContentRecord | null,
  publication: ContentInput,
) {
  if (kind !== 'organizer') return [];
  const before = organizerProfileFrom(current);
  const after = organizerProfileFrom(publication);
  return organizerProfileFields.flatMap((field) =>
    equal(before[field], after[field]) ? [] : [{ field, before: before[field], after: after[field] }],
  );
}

function organizerEdits({ submission, base, current, editor }: ReviewRow) {
  const submitted = submission.input.organizerProfile;
  const before = organizerProfileFrom(base);
  const published = organizerProfileFrom(current);
  const draft = editor?.state === 'draft' ? organizerProfileFrom(editor) : null;
  return organizerProfileFields.map((field) => {
    const requested = submitted?.[field] ?? before[field];
    const live = published[field];
    const savedDraft = draft?.[field] ?? live;
    const changed = !equal(before[field], requested);
    return {
      field,
      requested,
      changed,
      conflict:
        changed &&
        (conflictsWithEdit(before[field], requested, live) || conflictsWithEdit(live, requested, savedDraft)),
    };
  });
}

function prepare(row: ReviewRow) {
  const { submission, base, current, editor } = row;
  if (submission.targetId !== null && !current) throw new SubmissionPlanError('40001');
  const kind = submission.kind;
  const draft = editor?.state === 'draft' ? editor : null;
  const conflicts: string[] = [];
  const initial = current ?? base;
  const payload: ContentInput = {
    ...initial,
    name: initial?.name ?? submission.input.name,
    description: initial?.description ?? submission.input.description,
    links: [],
    ...(kind === 'project'
      ? {
          title: initial?.title ?? submission.input.title,
          cohort: submission.cohort,
          images: initial?.images ?? [],
          skills: initial?.skills ?? [],
        }
      : {}),
    ...(kind === 'organizer'
      ? {
          position: initial?.position ?? submission.input.position ?? undefined,
          isArchived: initial?.isArchived ?? row.archived ?? false,
          author: initial?.author ?? '',
          mbti: initial?.mbti ?? '',
          details: initial?.details ?? [],
          skills: initial?.skills ?? [],
        }
      : {}),
    ...(kind === 'review'
      ? {
          position: initial?.position ?? submission.input.position ?? undefined,
          cohort: submission.cohort,
          projectId: submission.input.projectId,
        }
      : {}),
  };
  for (const field of fields[kind]) {
    const before = editableValue(base, field);
    const requested = editableValue(submission.input, field);
    const liveValue = editableValue(current, field);
    const draftValue = editableValue(draft, field);
    const changed = base === null || !equal(before, requested);
    if (
      changed &&
      base &&
      (conflictsWithEdit(before, requested, liveValue) ||
        (draft && conflictsWithEdit(liveValue, requested, draftValue)))
    )
      conflicts.push(field);
    Object.assign(payload, { [field]: changed ? requested : liveValue });
  }
  if (kind === 'organizer') {
    const edits = organizerEdits(row).filter(({ changed }) => changed);
    const profile: OrganizerProfileInput = organizerProfileFrom(initial);
    for (const { field, requested, conflict } of edits) {
      if (conflict) conflicts.push(field);
      Object.assign(profile, { [field]: requested });
    }
    payload.mbti = profile.mbti;
    const editedDetails = new Set(edits.filter(({ field }) => field !== 'mbti').map(({ field }) => field));
    if (editedDetails.size > 0) {
      payload.details = [
        ...(initial?.details ?? []).filter(({ kind: detail }) => detail === 'share' || !editedDetails.has(detail)),
        ...organizerProfileDetails(profile).filter(
          ({ kind: detail }) => detail !== 'share' && editedDetails.has(detail),
        ),
      ];
    }
  }
  if (kind !== 'review') {
    payload.links.push(...(initial?.links ?? []).filter(({ kind }) => kind === 'email'));
  }
  if (payload.thumbnailId) {
    payload.legacyThumbnail = null;
    if (
      kind === 'organizer' &&
      payload.thumbnailId !== base?.thumbnailId &&
      payload.thumbnailId === submission.input.thumbnailId
    ) {
      payload.emoji = null;
    }
  }
  if (payload.pdfId) payload.legacyPdf = null;

  const publicationInput = contentRequest.safeParse({
    kind,
    action: 'save',
    id: submission.targetId,
    revisionId: editor?.revisionId ?? null,
    editNumber: editor?.editNumber ?? null,
    input: payload,
  });
  if (!publicationInput.success || publicationInput.data.action !== 'save') throw new SubmissionPlanError('22023');
  const input = publicationInput.data.input;
  const restoreDraft = draft
    ? Object.fromEntries(
        Object.entries(input).map(([key, value]) => [
          key,
          !equal(draft[key as keyof ContentInput], current?.[key as keyof ContentInput])
            ? draft[key as keyof ContentInput]
            : value,
        ]),
      )
    : null;
  if (kind === 'organizer' && draft && restoreDraft) {
    restoreDraft.details = detailKinds.flatMap((kind) => {
      const publishedDetails = (current?.details ?? []).filter((entry) => entry.kind === kind);
      const draftDetails = (draft.details ?? []).filter((entry) => entry.kind === kind);
      return equal(publishedDetails, draftDetails)
        ? (payload.details ?? []).filter((entry) => entry.kind === kind)
        : draftDetails;
    });
  }
  return {
    conflicts,
    item: {
      kind,
      linkId: submission.id,
      expectedLive: current?.revisionId ?? null,
      expectedRevision: editor?.revisionId ?? null,
      expectedEdit: editor?.editNumber ?? null,
      input,
      restoreDraft,
    },
  };
}

export function planSubmissionPublication(rows: ReviewRow[]) {
  const team = rows[0]?.submission.teamId;
  if (rows.some(({ submission }) => submission.teamId !== team) || (!team && rows.length !== 1))
    throw new SubmissionPlanError('22023');
  const prepared = rows.map((row) => ({ row, ...prepare(row) }));
  const items = prepared.map(({ item }) => item);
  const conflicts = prepared.flatMap(({ item, conflicts }) => conflicts.map((field) => ({ id: item.linkId, field })));
  const confirmation = createHash('sha256')
    .update(JSON.stringify(items.map(({ restoreDraft: _draft, ...item }) => item)))
    .digest('hex');
  return { prepared, team, items, conflicts, confirmation };
}
