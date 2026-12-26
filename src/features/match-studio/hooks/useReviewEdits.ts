import { useEffect, useMemo, useState } from "react";
import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import { isDeepEqual } from "../utils/deepEqual";
import { getDraftContent, type ReviewContent } from "../utils/reviewEditUtils";
import {
  loadStoredReview,
  removeStoredReview,
  saveStoredReview,
} from "../utils/reviewStorage";

/** What happened to the edits of an earlier visit, or to those of an earlier revision. */
export type ReviewNotice = "restored" | "discarded";

export interface ReviewEditor {
  /** The reviewed events, anchors and match fields; empty until a draft is loaded. */
  content: ReviewContent;
  /** Whether the review differs from the draft of the engine. */
  hasEdits: boolean;
  /** Whether the review differs from what was published last. */
  hasUnpublishedEdits: boolean;
  /** Whether a reload of the page would bring the edits back. */
  isStored: boolean;
  notice: ReviewNotice | null;
  dismissNotice: () => void;
  /**
   * Makes a change.
   *
   * @param label - Describes the change for `undo`.
   * @param mergeKey - Consecutive changes with the same key, e.g. of one text field, are taken
   *   back together.
   */
  edit: (
    label: string,
    change: (content: ReviewContent) => ReviewContent,
    mergeKey?: string,
  ) => void;
  /** Describes the change that `undo` takes back; `null` if there is none. */
  undoLabel: string | null;
  undo: () => void;
  /** Returns to the draft of the engine. */
  reset: () => void;
  /** Remembers what TTA has now. */
  markPublished: (content: ReviewContent) => void;
}

interface HistoryStep {
  label: string;
  mergeKey: string | undefined;
  /** The review before the change. */
  content: ReviewContent;
}

interface ReviewState {
  /** Revision that the review belongs to; `null` without a draft. */
  draftKey: string | null;
  /** The review without any edits. */
  base: ReviewContent;
  content: ReviewContent;
  published: ReviewContent | null;
  history: readonly HistoryStep[];
  isStored: boolean;
  notice: ReviewNotice | null;
}

const MAX_HISTORY_STEPS = 200;
const NO_CONTENT: ReviewContent = {
  events: [],
  timeAnchors: [],
  matchFields: {},
};
const NO_REVIEW: ReviewState = {
  draftKey: null,
  base: NO_CONTENT,
  content: NO_CONTENT,
  published: null,
  history: [],
  isStored: true,
  notice: null,
};

const getDraftKey = ({ draftId, revision }: StudioAnalysisDraft): string =>
  `${draftId}/${revision}`;

const isEdited = ({ base, content }: ReviewState): boolean =>
  !isDeepEqual(base, content);

/** Starts the review of a draft with the edits that the browser has kept for this revision. */
const openDraft = (
  projectId: string,
  draft: StudioAnalysisDraft,
  previous: ReviewState,
): ReviewState => {
  const base = getDraftContent(draft);
  const stored = loadStoredReview(projectId, draft);
  const review = { ...NO_REVIEW, draftKey: getDraftKey(draft), base };
  if (stored.kind === "restored") {
    const { content, isPublished } = stored;
    return {
      ...review,
      content,
      published: isPublished ? content : null,
      notice: "restored",
    };
  }
  const isDiscarded = stored.kind === "stale" || isEdited(previous);
  return {
    ...review,
    content: base,
    notice: isDiscarded ? "discarded" : null,
  };
};

/**
 * Keeps the edits of the final review with their history, and stores them in the browser.
 *
 * Edits belong to one revision of the draft. A new analysis or re-attribution may give the events
 * other players and times, so it starts the review again.
 *
 * Mount the component anew (`key`) for another project.
 *
 * @param draft - `null` until it is loaded.
 */
export function useReviewEdits(
  projectId: string,
  draft: StudioAnalysisDraft | null,
): ReviewEditor {
  const [state, setState] = useState(NO_REVIEW);
  if (draft && state.draftKey !== getDraftKey(draft)) {
    setState(openDraft(projectId, draft, state));
  }
  const { draftKey, base, content, published, history, notice } = state;

  useEffect(() => {
    if (notice === "discarded") removeStoredReview(projectId);
  }, [projectId, draftKey, notice]);

  const hasEdits = useMemo(() => isEdited(state), [state]);
  const hasUnpublishedEdits = useMemo(
    () => !isDeepEqual(published ?? base, content),
    [published, base, content],
  );

  const store = (nextContent: ReviewContent, isPublished: boolean): boolean =>
    draft !== null &&
    saveStoredReview(projectId, draft, nextContent, isPublished);

  const commit = (changes: Partial<ReviewState>) => {
    const next = { ...state, ...changes };
    const isPublished = next.content === next.published;
    setState({ ...next, isStored: store(next.content, isPublished) });
  };

  return {
    content,
    hasEdits,
    hasUnpublishedEdits,
    isStored: state.isStored,
    notice,
    dismissNotice: () => setState({ ...state, notice: null }),
    edit: (label, change, mergeKey) => {
      const isContinued =
        mergeKey !== undefined && history.at(-1)?.mergeKey === mergeKey;
      const step: HistoryStep = { label, mergeKey, content };
      commit({
        content: change(content),
        history: isContinued
          ? history
          : [...history, step].slice(-MAX_HISTORY_STEPS),
      });
    },
    undoLabel: history.at(-1)?.label ?? null,
    undo: () => {
      const step = history.at(-1);
      if (step) commit({ content: step.content, history: history.slice(0, -1) });
    },
    reset: () => commit({ content: base, published: null, history: [] }),
    markPublished: (publishedContent) => {
      const isStored = store(publishedContent, true);
      setState((current) => ({
        ...current,
        published: publishedContent,
        isStored,
      }));
    },
  };
}
