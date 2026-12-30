import type { NormalizedBox } from "../types/studioEngineTypes";
import { readItem, writeItem } from "./browserStorage";

/**
 * Keeps the corner of the pool where substitutes enter the water. The camera does not move during
 * a match, so one box per project shows that corner at any moment.
 */

const ITEM_PREFIX = "tta-match-studio-reentry-box:";
/** The sides of a box are rounded, so their sum may exceed the frame by a hair. */
const ROUNDING_TOLERANCE = 1e-6;

const getItemName = (projectId: string): string => `${ITEM_PREFIX}${projectId}`;

const isShare = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

/** Tells whether the side of a box has a length and lies within the frame. */
const isInFrame = (start: number, length: number): boolean =>
  length > 0 && start + length <= 1 + ROUNDING_TOLERANCE;

const toBox = (value: unknown): NormalizedBox | null => {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, w, h }: Partial<Record<keyof NormalizedBox, unknown>> = value;
  if (!isShare(x) || !isShare(y) || !isShare(w) || !isShare(h)) return null;
  return isInFrame(x, w) && isInFrame(y, h) ? { x, y, w, h } : null;
};

const parseBox = (item: string): NormalizedBox | null => {
  try {
    return toBox(JSON.parse(item));
  } catch {
    return null;
  }
};

/** Loads the box of a project; `null` if there is none that can be used. */
export const loadReentryBox = (projectId: string): NormalizedBox | null => {
  const item = readItem("localStorage", getItemName(projectId));
  return item === null ? null : parseBox(item);
};

/**
 * Stores the box of a project.
 *
 * @returns Whether the box will still be there after a reload of the page.
 */
export const saveReentryBox = (
  projectId: string,
  box: NormalizedBox,
): boolean => {
  const validBox = toBox(box);
  return (
    validBox !== null &&
    writeItem("localStorage", getItemName(projectId), JSON.stringify(validBox))
  );
};

/**
 * Removes the box of a project.
 *
 * @returns Whether it is gone; otherwise it may come back after a reload of the page.
 */
export const clearReentryBox = (projectId: string): boolean =>
  writeItem("localStorage", getItemName(projectId), "");
