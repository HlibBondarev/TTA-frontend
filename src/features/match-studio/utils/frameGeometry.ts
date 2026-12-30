import type {
  NormalizedBox,
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioProject,
} from "../types/studioEngineTypes";

/** Boxes on the frame of the review video, relative to its width and height. */

export interface FrameSize {
  width: number;
  height: number;
}

export interface FramePoint {
  x: number;
  y: number;
}

/** Side of the box that a single click selects. */
const CLICK_BOX_SIZE = 0.2;
/** A drag that is shorter than this is a click with an unsteady hand. */
const MIN_DRAG = 0.01;
/** Smaller regions show nothing but single pixels. */
const MIN_BOX_SIZE = 0.04;
/** Surroundings that are added on every side of a player, as a share of the player's size. */
const ACTOR_PADDING = 0.5;
const MIN_ACTOR_BOX_SIZE = 0.1;
const CORNER_COUNT = 4;
/** A swimmer leaves a box within about this time. */
const SAME_MOMENT_SEC = 0.5;
const DECIMALS = 5;

const clamp = (value: number, max = 1): number =>
  Math.min(Math.max(value, 0), max);

const round = (value: number): number => Number(value.toFixed(DECIMALS));

/** Size of the review video, of which only the shape matters for a box. */
export const getFrameSize = (
  { stitchState }: Pick<StudioProject, "stitchState">,
  { videoMetadata }: Pick<StudioAnalysisDraft, "videoMetadata">,
): FrameSize => {
  const { segmentMap } = stitchState;
  return segmentMap
    ? { width: segmentMap.reviewWidth, height: segmentMap.reviewHeight }
    : { width: videoMetadata.width, height: videoMetadata.height };
};

/** Moves a box into the frame; its size only changes if it is larger than the frame. */
const fitIntoFrame = ({ x, y, w, h }: NormalizedBox): NormalizedBox => {
  const width = round(Math.min(w, 1));
  const height = round(Math.min(h, 1));
  return {
    x: round(clamp(x, 1 - width)),
    y: round(clamp(y, 1 - height)),
    w: width,
    h: height,
  };
};

const createCenteredBox = (
  center: FramePoint,
  w: number,
  h: number,
): NormalizedBox =>
  fitIntoFrame({ x: center.x - w / 2, y: center.y - h / 2, w, h });

/** Reads `[x1, y1, x2, y2]` of the engine; `null` if it is no box. */
export const toActorBox = (
  corners: readonly number[] | null,
): NormalizedBox | null => {
  if (corners?.length !== CORNER_COUNT) return null;
  const [x1, y1, x2, y2] = corners.map((corner) => clamp(corner));
  return x1 < x2 && y1 < y2
    ? { x: round(x1), y: round(y1), w: round(x2 - x1), h: round(y2 - y1) }
    : null;
};

/** Region of one frame. */
export interface FrameRegion {
  box: NormalizedBox;
  videoTimeSec: number;
}

/** Tells whether the video shows about the moment to which a region belongs. */
export const isShownAt = (
  region: FrameRegion | null,
  currentSec: number,
): region is FrameRegion =>
  region !== null &&
  Math.abs(region.videoTimeSec - currentSec) <= SAME_MOMENT_SEC;

/** Where the analysis has seen the player of an event. */
export type ActorSighting = FrameRegion;

/**
 * Finds out where the player of an event was seen.
 *
 * @param events - Events of the analysis. The reviewer may have moved them since then, but the
 *   player was seen at the original time.
 */
export const findActorSighting = (
  events: readonly StudioDraftEvent[],
  eventId: string | undefined,
): ActorSighting | null => {
  const event = events.find(({ id }) => id === eventId);
  const box = toActorBox(event?.actorBboxNormalized ?? null);
  const videoTimeSec = event?.videoTimeSec ?? null;
  return box && videoTimeSec !== null ? { box, videoTimeSec } : null;
};

/** Region around a player that shows the cap and what is next to it. */
export const getActorLoupeBox = ({ x, y, w, h }: NormalizedBox): NormalizedBox =>
  createCenteredBox(
    { x: x + w / 2, y: y + h / 2 },
    Math.max(w * (1 + 2 * ACTOR_PADDING), MIN_ACTOR_BOX_SIZE),
    Math.max(h * (1 + 2 * ACTOR_PADDING), MIN_ACTOR_BOX_SIZE),
  );

/**
 * Region that was chosen with the mouse: exactly the rectangle of a drag, or a box around the
 * point of a click.
 */
export const getSelectedBox = (
  start: FramePoint,
  end: FramePoint,
): NormalizedBox => {
  const w = Math.abs(end.x - start.x);
  const h = Math.abs(end.y - start.y);
  if (w < MIN_DRAG && h < MIN_DRAG) {
    return createCenteredBox(start, CLICK_BOX_SIZE, CLICK_BOX_SIZE);
  }
  return createCenteredBox(
    { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    Math.max(w, MIN_BOX_SIZE),
    Math.max(h, MIN_BOX_SIZE),
  );
};

/**
 * Turns a position on the screen into a point of the frame. The player shows the whole frame in
 * the middle of its area, so there may be bars beside it.
 */
export const toFramePoint = (
  { clientX, clientY }: { clientX: number; clientY: number },
  area: Pick<DOMRect, "left" | "top" | "width" | "height">,
  frame: FrameSize,
): FramePoint => {
  const scale = Math.min(area.width / frame.width, area.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  const left = area.left + (area.width - width) / 2;
  const top = area.top + (area.height - height) / 2;
  return {
    x: clamp((clientX - left) / width),
    y: clamp((clientY - top) / height),
  };
};
