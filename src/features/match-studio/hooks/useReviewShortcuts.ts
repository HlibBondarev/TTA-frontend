import type { RefObject } from "react";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { findTopCandidate, getEventPlayers } from "../utils/attributionUtils";
import {
  assignPlayer,
  CONFIRM_CHANGE,
  CONFIRM_LABEL,
  getPlayerLabel,
} from "../utils/reviewEditUtils";
import type { FinalReview } from "./useFinalReview";
import { usePlayerShortcuts } from "./usePlayerShortcuts";

export interface ReviewShortcutsInput {
  review: FinalReview;
  /** Whether the list of the events is shown; only there the selected event can be changed. */
  isListShown: boolean;
  showList: () => void;
  onEdit: (label: string, changes: Partial<StudioDraftEvent>) => void;
}

/** Keys of the final review: those of the video, and those that settle an event. */
export function useReviewShortcuts(
  containerRef: RefObject<HTMLElement | null>,
  { review, isListShown, showList, onEdit }: ReviewShortcutsInput,
): void {
  const { playback, selection, evidence, timeline } = review;
  const selected = isListShown ? selection.selected : null;

  const acceptTopCandidate = (event: StudioDraftEvent) => {
    const player = findTopCandidate(
      getEventPlayers(timeline.source, event),
      event,
    );
    const isAccepted =
      player?.lineupId === event.matchLineupId && !event.needsReview;
    // Pressing the key again must not fill the history with changes that change nothing.
    if (player && !isAccepted) {
      onEdit(getPlayerLabel(player), assignPlayer(player));
    }
  };

  usePlayerShortcuts(containerRef, {
    togglePlay: playback.togglePlay,
    step: playback.step,
    clearSelection: evidence.isSelecting
      ? evidence.stopSelecting
      : selection.clear,
    selectNeighbor: (direction) => {
      showList();
      selection.selectNeighbor(direction);
    },
    confirmSelected: selected?.needsReview
      ? () => onEdit(CONFIRM_LABEL, CONFIRM_CHANGE)
      : undefined,
    acceptTopCandidate: selected
      ? () => acceptTopCandidate(selected)
      : undefined,
  });
}
