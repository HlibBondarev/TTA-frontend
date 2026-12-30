import { useEffect, useEffectEvent, type RefObject } from "react";

const SMALL_STEP_SEC = 1;
const LARGE_STEP_SEC = 5;
const SPACE_KEY = " ";
/** They need the keys themselves. A checkbox only needs the space bar, but it keeps the focus. */
const EDITABLE_ELEMENTS =
  'input:not([type="checkbox"]), select, textarea, [contenteditable]:not([contenteditable="false"])';
/** The space bar presses, opens or checks them. */
const SPACE_KEY_ELEMENTS =
  'button, a, summary, [role="button"], input[type="checkbox"]';
const UNAVAILABLE_CONTAINERS = "[hidden], [inert]";
/** Marks a part of the page whose controls use the arrow keys themselves, e.g. a map. */
export const ARROW_KEYS_ATTRIBUTE = "data-uses-arrow-keys";
const STEP_DIRECTIONS: Readonly<Partial<Record<string, number>>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
};

export type NeighborDirection = "previous" | "next";

/** By character, and by position for keyboards that have other letters there. */
const NEIGHBOR_DIRECTIONS: Readonly<
  Partial<Record<string, NeighborDirection>>
> = {
  "[": "previous",
  BracketLeft: "previous",
  "]": "next",
  BracketRight: "next",
};

/** Keys by their position, so they are the same on English and Ukrainian keyboards. */
const CONFIRM_CODE = "KeyC";
const ACCEPT_CODE = "Digit1";

export interface PlayerShortcutActions {
  togglePlay: () => void;
  step: (deltaSec: number) => void;
  /** Clears the selection of the step, if it has one. */
  clearSelection?: () => void;
  /** Goes on in the list of the step, if it has one. */
  selectNeighbor?: (direction: NeighborDirection) => void;
  /** Accepts the selected item as it is. */
  confirmSelected?: () => void;
  /** Accepts the first suggestion for the selected item. */
  acceptTopCandidate?: () => void;
}

const isInside = (target: EventTarget | null, selector: string): boolean =>
  target instanceof Element && target.closest(selector) !== null;

const isIgnored = (event: KeyboardEvent): boolean =>
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  isInside(event.target, EDITABLE_ELEMENTS);

/**
 * Keeps a key from everything else. The browser controls of a video that has the focus would react
 * to it as well, so that an arrow key would move twice.
 */
const takeOver = (event: KeyboardEvent): void => {
  event.preventDefault();
  event.stopPropagation();
};

/**
 * Buttons that are clicked with the mouse do not take the focus, and no field keeps it. The space
 * bar would otherwise press the button or change the field again instead of controlling the video.
 */
const releaseFocus = (event: MouseEvent): void => {
  if (!isInside(event.target, "button")) return;
  event.preventDefault();
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
};

const getStepSec = ({ key, shiftKey, target }: KeyboardEvent): number => {
  const direction = STEP_DIRECTIONS[key];
  if (!direction || isInside(target, `[${ARROW_KEYS_ATTRIBUTE}]`)) return 0;
  return direction * (shiftKey ? LARGE_STEP_SEC : SMALL_STEP_SEC);
};

/** What a key does in the list of the step; `undefined` if the step has no such action now. */
const getListAction = (
  { key, code }: KeyboardEvent,
  {
    selectNeighbor,
    confirmSelected,
    acceptTopCandidate,
  }: PlayerShortcutActions,
): (() => void) | undefined => {
  const direction = NEIGHBOR_DIRECTIONS[key] ?? NEIGHBOR_DIRECTIONS[code];
  if (direction) return selectNeighbor && (() => selectNeighbor(direction));
  if (code === CONFIRM_CODE) return confirmSelected;
  return code === ACCEPT_CODE ? acceptTopCandidate : undefined;
};

/** Plays or pauses, unless the space bar already does something where the focus is. */
const handleSpace = (event: KeyboardEvent, togglePlay: () => void): void => {
  if (isInside(event.target, SPACE_KEY_ELEMENTS)) return;
  // The page must not scroll while the key is held down.
  takeOver(event);
  if (!event.repeat) togglePlay();
};

/**
 * Controls the video with the keyboard while its step is shown: `Space` plays or pauses, the arrow
 * keys move by a second (with `Shift` by five) and `Escape` clears the selection. `[` and `]` go
 * to the previous and to the next item of a list, `C` confirms the selected one and `1` accepts
 * its first suggestion.
 *
 * Only the arrow keys repeat while they are held down, and only they can be used with `Shift`.
 */
export function usePlayerShortcuts(
  containerRef: RefObject<HTMLElement | null>,
  actions: PlayerShortcutActions,
): void {
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      isIgnored(event) ||
      isInside(containerRef.current, UNAVAILABLE_CONTAINERS)
    ) {
      return;
    }
    const stepSec = getStepSec(event);
    if (stepSec !== 0) {
      takeOver(event);
      actions.step(stepSec);
      return;
    }
    if (event.shiftKey) return;
    if (event.key === SPACE_KEY) {
      handleSpace(event, actions.togglePlay);
      return;
    }
    if (event.repeat) return;
    if (event.key === "Escape") {
      actions.clearSelection?.();
      return;
    }
    const listAction = getListAction(event, actions);
    if (!listAction) return;
    takeOver(event);
    listAction();
  });

  useEffect(() => {
    const container = containerRef.current;
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event);
    globalThis.addEventListener("keydown", onKeyDown, true);
    container?.addEventListener("mousedown", releaseFocus);
    return () => {
      globalThis.removeEventListener("keydown", onKeyDown, true);
      container?.removeEventListener("mousedown", releaseFocus);
    };
  }, [containerRef]);
}
