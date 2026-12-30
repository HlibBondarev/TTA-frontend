import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import { isDeepEqual } from "../utils/deepEqual";
import { getDraftContent, type ReviewContent } from "../utils/reviewEditUtils";
import {
  hasForeignChange,
  hasStoredEdits,
  loadStoredReview,
  removeStoredReview,
  saveStoredReview,
  watchStoredReview,
  type PublishedReview,
  type ReviewRecord,
} from "../utils/reviewStorage";

/** What happened to the edits of an earlier visit, or to those of an earlier revision. */
export type ReviewNotice = "restored" | "discarded";

export interface ReviewEditor {
  /** The reviewed events, anchors and match fields; empty until a draft is loaded. */
  content: ReviewContent;
  /** Whether the review differs from the draft of the engine, also before that is loaded. */
  hasEdits: boolean;
  /** Whether the review or the stays in the water differ from what was published last. */
  hasUnpublishedEdits: boolean;
  /** Whether a reload of the page would bring the edits back. */
  isStored: boolean;
  /** Whether another tab has changed the stored edits, which are left alone from then on. */
  hasStorageConflict: boolean;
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
  /** Returns to the draft of the engine; TTA keeps what was published. */
  reset: () => void;
  /** Remembers what TTA has now. */
  markPublished: (review: PublishedReview) => void;
}

interface HistoryStep {
  label: string;
  mergeKey: string | undefined;
  /** The review before the change. */
  content: ReviewContent;
}

interface ReviewState extends ReviewRecord {
  /** Revision that the review belongs to; `null` without a draft. */
  draftKey: string | null;
  /** The review without any edits. */
  base: ReviewContent;
  history: readonly HistoryStep[];
  /** Token of the stored record that this tab has read or written last. */
  writeToken: string | null;
  /** Stored record of an earlier revision, which has to be removed. */
  outdatedRecord: { writeToken: string | null } | null;
  isStored: boolean;
  hasStorageConflict: boolean;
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
  writeToken: null,
  outdatedRecord: null,
  isStored: true,
  hasStorageConflict: false,
  notice: null,
};

const getDraftKey = ({ draftId, revision }: StudioAnalysisDraft): string =>
  `${draftId}/${revision}`;

const isEdited = ({
  base,
  content,
}: Pick<ReviewState, "base" | "content">): boolean =>
  !isDeepEqual(base, content);

/** Starts the review of a draft with the edits that the browser has kept for this revision. */
const openDraft = (
  projectId: string,
  draft: StudioAnalysisDraft,
  previous: ReviewState,
): ReviewState => {
  const base = getDraftContent(draft);
  const stored = loadStoredReview(projectId, draft);
  const review = {
    ...NO_REVIEW,
    draftKey: getDraftKey(draft),
    base,
    content: base,
  };
  if (stored.kind === "restored") {
    const { content, published, writeToken } = stored;
    return {
      ...review,
      content,
      published,
      writeToken,
      // Without edits, only what TTA has was stored.
      notice: isEdited({ base, content }) ? "restored" : null,
    };
  }
  const isOutdated = stored.kind === "outdated";
  const isDiscarded = isEdited(previous) || (isOutdated && stored.hasEdits);
  return {
    ...review,
    outdatedRecord: isOutdated ? { writeToken: stored.writeToken } : null,
    hasStorageConflict: stored.kind === "newer",
    notice: isDiscarded ? "discarded" : null,
  };
};

/**
 * Keeps the edits of the final review with their history, and stores them in the browser.
 *
 * Edits belong to one revision of the draft. A new analysis or re-attribution may give the events
 * other players and times, so it starts the review again.
 *
 * Another tab may review the same project. As soon as it stores something, this tab leaves the
 * record alone and asks for a reload.
 *
 * Mount the component anew (`key`) for another project.
 *
 * @param draft - `null` until it is loaded.
 * @param presencesFingerprint - Identifies the stays in the water that would be published now.
 */
export function useReviewEdits(
  projectId: string,
  draft: StudioAnalysisDraft | null,
  presencesFingerprint: string,
): ReviewEditor {
  const [hasEarlierEdits] = useState(() => hasStoredEdits(projectId));
  const [state, setState] = useState(NO_REVIEW);
  if (draft && state.draftKey !== getDraftKey(draft)) {
    setState(openDraft(projectId, draft, state));
  }
  const { draftKey, base, content, published, history } = state;
  const { writeToken, outdatedRecord, hasStorageConflict } = state;

  // TTA answers to a callback of an earlier render, which needs the latest token all the same.
  const knownWriteTokenRef = useRef(writeToken);
  useEffect(() => {
    knownWriteTokenRef.current = writeToken;
  }, [writeToken]);

  useEffect(() => {
    if (outdatedRecord) removeStoredReview(projectId, outdatedRecord.writeToken);
  }, [projectId, outdatedRecord]);

  useEffect(() => {
    if (draftKey === null) return;
    return watchStoredReview(projectId, () => {
      if (!hasForeignChange(projectId, knownWriteTokenRef.current)) return;
      setState((current) => ({ ...current, hasStorageConflict: true }));
    });
  }, [projectId, draftKey]);

  const isChanged = useMemo(() => isEdited({ base, content }), [base, content]);
  const hasUnpublishedEdits = useMemo(
    () =>
      published
        ? !isDeepEqual(published, { content, presencesFingerprint })
        : isChanged,
    [published, content, presencesFingerprint, isChanged],
  );

  /** Stores the review, unless that would destroy the edits of another tab. */
  const store = (record: ReviewRecord): Partial<ReviewState> => {
    if (!draft || hasStorageConflict) return { isStored: false };
    const result = saveStoredReview(
      projectId,
      draft,
      record,
      knownWriteTokenRef.current,
    );
    if (result.kind === "conflict") {
      return { isStored: false, hasStorageConflict: true };
    }
    if (result.kind === "failed") return { isStored: false };
    knownWriteTokenRef.current = result.writeToken;
    return { isStored: true, writeToken: result.writeToken };
  };

  const commit = (
    changes: Partial<Pick<ReviewState, "content" | "published" | "history">>,
  ) => {
    const storage = store({ content, published, ...changes });
    setState((current) => ({ ...current, ...changes, ...storage }));
  };

  return {
    content,
    hasEdits: draftKey === null ? hasEarlierEdits : isChanged,
    hasUnpublishedEdits,
    // What another tab has stored are not the edits of this one.
    isStored: state.isStored && !hasStorageConflict,
    hasStorageConflict,
    notice: state.notice,
    dismissNotice: () => setState((current) => ({ ...current, notice: null })),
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
    reset: () => commit({ content: base, history: [] }),
    markPublished: (review) => commit({ published: review }),
  };
}
