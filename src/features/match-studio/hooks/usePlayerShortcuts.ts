import { useEffect, useEffectEvent, type RefObject } from "react";

const SMALL_STEP_SEC = 1;
const LARGE_STEP_SEC = 5;
const SPACE_KEY = " ";
const EDITABLE_ELEMENTS =
  'input, select, textarea, [contenteditable]:not([contenteditable="false"])';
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

export interface PlayerShortcutActions {
  togglePlay: () => void;
  step: (deltaSec: number) => void;
  clearSelection: () => void;
  /** Goes on in the list of the step, if it has one. */
  selectNeighbor?: (direction: NeighborDirection) => void;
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

const getNeighborDirection = ({
  key,
  code,
}: KeyboardEvent): NeighborDirection | undefined =>
  NEIGHBOR_DIRECTIONS[key] ?? NEIGHBOR_DIRECTIONS[code];

/**
 * Controls the video with the keyboard while its step is shown: `Space` plays or pauses, the arrow
 * keys move by a second (with `Shift` by five) and `Escape` clears the selection. `[` and `]` go
 * to the previous and to the next item of a list.
 */
export function usePlayerShortcuts(
  containerRef: RefObject<HTMLElement | null>,
  { togglePlay, step, clearSelection, selectNeighbor }: PlayerShortcutActions,
): void {
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      isIgnored(event) ||
      isInside(containerRef.current, UNAVAILABLE_CONTAINERS)
    ) {
      return;
    }
    const stepSec = getStepSec(event);
    const neighbor = getNeighborDirection(event);
    if (stepSec !== 0) {
      takeOver(event);
      step(stepSec);
    } else if (neighbor && selectNeighbor) {
      takeOver(event);
      selectNeighbor(neighbor);
    } else if (event.key === "Escape") {
      clearSelection();
    } else if (event.key === SPACE_KEY && !isInside(event.target, "button")) {
      takeOver(event);
      if (!event.repeat) togglePlay();
    }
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
