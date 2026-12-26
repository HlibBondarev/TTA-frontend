import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import { readItem, writeItem } from "./browserStorage";
import { isDeepEqual } from "./deepEqual";
import {
  getDraftContent,
  type MatchFields,
  type ReviewContent,
} from "./reviewEditUtils";

/**
 * Keeps the edits of the final review in this browser, because the engine cannot store them.
 *
 * Only the differences to the draft are stored, together with the revision they were made on. They
 * mean nothing for another revision, whose events may have other players.
 *
 * All tabs share the record of a project. Each save gives it a new token, and a tab only replaces
 * or removes the record whose token it knows, so it never destroys the edits of another tab.
 */

const ITEM_PREFIX = "tta-match-studio-review:";
const FORMAT_VERSION = 1;

interface ItemChanges<T> {
  /** Changed and added items. */
  changed: T[];
  deletedIds: string[];
}

/** Differences between a review and its draft. */
interface StoredContent {
  events: ItemChanges<ReviewContent["events"][number]>;
  timeAnchors: ItemChanges<ReviewContent["timeAnchors"][number]>;
  matchFields: Partial<MatchFields>;
}

interface StoredReview extends StoredContent {
  version: typeof FORMAT_VERSION;
  /** Changes with every save. */
  writeToken: string;
  draftId: string;
  revision: number;
  draftCreatedAt: string;
  /** Missing until the match is published. */
  published?: StoredContent & { presencesFingerprint: string };
}

/** What TTA has got last. */
export interface PublishedReview {
  content: ReviewContent;
  /** Identifies the stays in the water, which do not belong to the edits of the review. */
  presencesFingerprint: string;
}

/** What has to survive a reload of the page. */
export interface ReviewRecord {
  content: ReviewContent;
  published: PublishedReview | null;
}

export type StoredReviewResult =
  | { kind: "none" }
  | ({ kind: "restored"; writeToken: string } & ReviewRecord)
  /** Nobody can use it any more; it has no token if it is not readable. */
  | { kind: "outdated"; writeToken: string | null; hasEdits: boolean }
  /** Another tab already works on a later draft. */
  | { kind: "newer" };

export type SaveResult =
  /** Without a token, there was nothing to keep and the record was removed. */
  | { kind: "saved"; writeToken: string | null }
  | { kind: "failed" }
  /** Another tab has changed the record since this one has read or written it. */
  | { kind: "conflict" };

const getItemName = (projectId: string): string => `${ITEM_PREFIX}${projectId}`;

// ------------------------------------------------------------------ differences

const getItemChanges = <T extends { id: string }>(
  base: readonly T[],
  current: readonly T[],
): ItemChanges<T> => {
  const baseById = new Map(base.map((item) => [item.id, item]));
  const currentIds = new Set(current.map(({ id }) => id));
  return {
    changed: current.filter(
      (item) => !isDeepEqual(item, baseById.get(item.id)),
    ),
    deletedIds: base.map(({ id }) => id).filter((id) => !currentIds.has(id)),
  };
};

const applyItemChanges = <T extends { id: string }>(
  base: readonly T[],
  { changed, deletedIds }: ItemChanges<T>,
): T[] => {
  const baseIds = new Set(base.map(({ id }) => id));
  const changedById = new Map(changed.map((item) => [item.id, item]));
  return [
    ...base
      .filter(({ id }) => !deletedIds.includes(id))
      .map((item) => changedById.get(item.id) ?? item),
    ...changed.filter(({ id }) => !baseIds.has(id)),
  ];
};

const toStoredContent = (
  draft: StudioAnalysisDraft,
  { events, timeAnchors, matchFields }: ReviewContent,
): StoredContent => ({
  events: getItemChanges(draft.events, events),
  timeAnchors: getItemChanges(draft.timeAnchors, timeAnchors),
  matchFields,
});

const toReviewContent = (
  draft: StudioAnalysisDraft,
  { events, timeAnchors, matchFields }: StoredContent,
): ReviewContent => ({
  events: applyItemChanges(draft.events, events),
  timeAnchors: applyItemChanges(draft.timeAnchors, timeAnchors),
  matchFields,
});

const hasChanges = ({
  events,
  timeAnchors,
  matchFields,
}: StoredContent): boolean =>
  [
    events.changed,
    events.deletedIds,
    timeAnchors.changed,
    timeAnchors.deletedIds,
    Object.keys(matchFields),
  ].some(({ length }) => length > 0);

// ------------------------------------------------------------------ format

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasId = (value: unknown): boolean =>
  isRecord(value) && typeof value.id === "string";

const isItemChanges = (value: unknown): boolean =>
  isRecord(value) &&
  Array.isArray(value.changed) &&
  value.changed.every((item) => hasId(item)) &&
  Array.isArray(value.deletedIds);

const isStoredContent = (value: Record<string, unknown>): boolean =>
  isItemChanges(value.events) &&
  isItemChanges(value.timeAnchors) &&
  isRecord(value.matchFields);

const isStoredPublication = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.presencesFingerprint === "string" &&
  isStoredContent(value);

/** The items were written by this module, so only their outline is checked. */
const isStoredReview = (value: unknown): value is StoredReview =>
  isRecord(value) &&
  value.version === FORMAT_VERSION &&
  typeof value.writeToken === "string" &&
  typeof value.draftId === "string" &&
  typeof value.revision === "number" &&
  typeof value.draftCreatedAt === "string" &&
  isStoredContent(value) &&
  (value.published === undefined || isStoredPublication(value.published));

const parseStoredReview = (item: string): StoredReview | null => {
  try {
    const value: unknown = JSON.parse(item);
    return isStoredReview(value) ? value : null;
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------ access

interface StoredItem {
  exists: boolean;
  /** `null` if there is none, or if it is not readable. */
  review: StoredReview | null;
}

const readStoredItem = (projectId: string): StoredItem => {
  const item = readItem("localStorage", getItemName(projectId));
  return {
    exists: item !== null,
    review: item === null ? null : parseStoredReview(item),
  };
};

/** Tells whether another tab has changed the record since this one has read or written it. */
export const hasForeignChange = (
  projectId: string,
  knownWriteToken: string | null,
): boolean => {
  const { exists, review } = readStoredItem(projectId);
  const isUnreadable = exists && review === null;
  return !isUnreadable && (review?.writeToken ?? null) !== knownWriteToken;
};

/** Tells whether the edits of an earlier visit are stored, before the draft itself is loaded. */
export const hasStoredEdits = (projectId: string): boolean => {
  const { review } = readStoredItem(projectId);
  return review !== null && hasChanges(review);
};

const isLaterDraft = (
  stored: StoredReview,
  { draftId, revision, createdAt }: StudioAnalysisDraft,
): boolean =>
  stored.draftId === draftId
    ? stored.revision > revision
    : Date.parse(stored.draftCreatedAt) > Date.parse(createdAt);

/** Loads the edits of a project, if they were made on this revision of the draft. */
export const loadStoredReview = (
  projectId: string,
  draft: StudioAnalysisDraft,
): StoredReviewResult => {
  const { exists, review } = readStoredItem(projectId);
  if (!exists) return { kind: "none" };
  if (!review) return { kind: "outdated", writeToken: null, hasEdits: true };
  const { writeToken, published } = review;
  if (review.draftId === draft.draftId && review.revision === draft.revision) {
    return {
      kind: "restored",
      writeToken,
      content: toReviewContent(draft, review),
      published: published
        ? {
            content: toReviewContent(draft, published),
            presencesFingerprint: published.presencesFingerprint,
          }
        : null,
    };
  }
  return isLaterDraft(review, draft)
    ? { kind: "newer" }
    : { kind: "outdated", writeToken, hasEdits: hasChanges(review) };
};

/** Removes an outdated record, unless another tab has replaced it in the meantime. */
export const removeStoredReview = (
  projectId: string,
  knownWriteToken: string | null,
): void => {
  if (hasForeignChange(projectId, knownWriteToken)) return;
  writeItem("localStorage", getItemName(projectId), "");
};

/** Removes the edits of a deleted project, whichever tab has made them. */
export const removeReviewOfDeletedProject = (projectId: string): void => {
  writeItem("localStorage", getItemName(projectId), "");
};

/**
 * Stores the edits of a project together with what TTA has, or removes the record when there is
 * neither.
 *
 * @param knownWriteToken - Token of the record that this tab has read or written last.
 */
export const saveStoredReview = (
  projectId: string,
  draft: StudioAnalysisDraft,
  { content, published }: ReviewRecord,
  knownWriteToken: string | null,
): SaveResult => {
  if (hasForeignChange(projectId, knownWriteToken)) return { kind: "conflict" };
  const itemName = getItemName(projectId);
  if (!published && isDeepEqual(content, getDraftContent(draft))) {
    return writeItem("localStorage", itemName, "")
      ? { kind: "saved", writeToken: null }
      : { kind: "failed" };
  }
  const review: StoredReview = {
    version: FORMAT_VERSION,
    writeToken: crypto.randomUUID(),
    draftId: draft.draftId,
    revision: draft.revision,
    draftCreatedAt: draft.createdAt,
    ...toStoredContent(draft, content),
    ...(published && {
      published: {
        ...toStoredContent(draft, published.content),
        presencesFingerprint: published.presencesFingerprint,
      },
    }),
  };
  return writeItem("localStorage", itemName, JSON.stringify(review))
    ? { kind: "saved", writeToken: review.writeToken }
    : { kind: "failed" };
};

/**
 * Reports when another tab stores or removes the edits of a project.
 *
 * @returns Stops the reports.
 */
export const watchStoredReview = (
  projectId: string,
  onChange: () => void,
): (() => void) => {
  const handleStorage = ({ key }: StorageEvent) => {
    // There is no key when the whole storage was cleared.
    if (key === null || key === getItemName(projectId)) onChange();
  };
  globalThis.addEventListener("storage", handleStorage);
  return () => globalThis.removeEventListener("storage", handleStorage);
};
