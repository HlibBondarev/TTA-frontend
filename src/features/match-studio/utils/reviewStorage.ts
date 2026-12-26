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
 */

const ITEM_PREFIX = "tta-match-studio-review:";
const FORMAT_VERSION = 1;

interface ItemChanges<T> {
  /** Changed and added items. */
  changed: T[];
  deletedIds: string[];
}

interface StoredReview {
  version: typeof FORMAT_VERSION;
  draftId: string;
  revision: number;
  /** Whether TTA has exactly this review. */
  isPublished: boolean;
  events: ItemChanges<ReviewContent["events"][number]>;
  timeAnchors: ItemChanges<ReviewContent["timeAnchors"][number]>;
  matchFields: Partial<MatchFields>;
}

/** Edits that the browser has kept; `stale` ones belong to another revision of the draft. */
export type StoredReviewResult =
  | { kind: "none" | "stale" }
  | { kind: "restored"; content: ReviewContent; isPublished: boolean };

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

/** The items were written by this module, so only their outline is checked. */
const isStoredReview = (value: unknown): value is StoredReview =>
  isRecord(value) &&
  value.version === FORMAT_VERSION &&
  typeof value.draftId === "string" &&
  typeof value.revision === "number" &&
  isItemChanges(value.events) &&
  isItemChanges(value.timeAnchors) &&
  isRecord(value.matchFields);

const parseStoredReview = (item: string): StoredReview | null => {
  try {
    const value: unknown = JSON.parse(item);
    return isStoredReview(value) ? value : null;
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------ access

/** Loads the edits of a project, if they were made on this revision of the draft. */
export const loadStoredReview = (
  projectId: string,
  draft: StudioAnalysisDraft,
): StoredReviewResult => {
  const item = readItem("localStorage", getItemName(projectId));
  if (item === null) return { kind: "none" };
  const stored = parseStoredReview(item);
  if (
    stored?.draftId !== draft.draftId ||
    stored.revision !== draft.revision
  ) {
    return { kind: "stale" };
  }
  return {
    kind: "restored",
    content: {
      events: applyItemChanges(draft.events, stored.events),
      timeAnchors: applyItemChanges(draft.timeAnchors, stored.timeAnchors),
      matchFields: stored.matchFields,
    },
    isPublished: stored.isPublished,
  };
};

export const removeStoredReview = (projectId: string): void => {
  writeItem("localStorage", getItemName(projectId), "");
};

/**
 * Stores the edits of a project, or removes them when the draft is unchanged.
 *
 * @returns Whether the browser has stored them.
 */
export const saveStoredReview = (
  projectId: string,
  draft: StudioAnalysisDraft,
  content: ReviewContent,
  isPublished: boolean,
): boolean => {
  const review: StoredReview = {
    version: FORMAT_VERSION,
    draftId: draft.draftId,
    revision: draft.revision,
    isPublished,
    events: getItemChanges(draft.events, content.events),
    timeAnchors: getItemChanges(draft.timeAnchors, content.timeAnchors),
    matchFields: content.matchFields,
  };
  const isUnchanged = isDeepEqual(content, getDraftContent(draft));
  return writeItem(
    "localStorage",
    getItemName(projectId),
    isUnchanged ? "" : JSON.stringify(review),
  );
};
