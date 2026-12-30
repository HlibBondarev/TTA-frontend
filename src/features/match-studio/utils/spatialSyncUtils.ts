import type {
  StudioDraftEvent,
  StudioEventDefinitionPair,
} from "../types/studioEngineTypes";
import type { EventLabeler } from "./eventDefinitionRules";
import {
  assignLocation,
  assignShotLocation,
  editEvent,
  MAX_COORDINATE,
  roundCoordinate,
  type ReviewContent,
} from "./reviewEditUtils";
import { describeEvent } from "./reviewTimelineUtils";

/**
 * Places the two events of one action together. The rules are those of the engine
 * (`spatial_coords.py`) and of the roadmap of Match Studio, Section 2.5:
 *
 * - A place on the field is told from the view of the team of the event. The teams attack in
 *   opposite directions, so for the other one it is `(100 - x, 100 - y)`.
 * - A place on the shot map is told from the view of the field, so it is the same for both.
 *
 * Which events share which place is data: the event definition pairs of the match snapshot tell it
 * for every sport.
 */

export type SpatialMap = "field" | "goal";

type EventPairs = readonly StudioEventDefinitionPair[];
type SpatialChanges = Pick<
  Partial<StudioDraftEvent>,
  "locationX" | "locationY" | "shotLocationX" | "shotLocationY"
>;

/** Two reports of one moment are at most this far apart. */
const ONE_MOMENT_SEC = 2;

/** Finds the rules of two events, whichever of them comes first in the pair. */
const findPair = (
  pairs: EventPairs,
  { eventDefinitionId: one }: StudioDraftEvent,
  { eventDefinitionId: other }: StudioDraftEvent,
): StudioEventDefinitionPair | undefined =>
  pairs.find(
    ({ firstEventDefinitionId: first, secondEventDefinitionId: second }) =>
      (first === one && second === other) ||
      (first === other && second === one),
  );

// ------------------------------------------------------------------ partner

/** The event of the other team to which an event is linked. */
const findLinkedPartner = (
  events: readonly StudioDraftEvent[],
  { mirroredEventId, teamSide }: StudioDraftEvent,
): StudioDraftEvent | null =>
  events.find(
    (event) => event.id === mirroredEventId && event.teamSide !== teamSide,
  ) ?? null;

/**
 * Tells whether two events without a link may be two reports of one action. The video reports for
 * example a steal and the turnover that it caused separately.
 */
const isInferable = (
  pairs: EventPairs,
  event: StudioDraftEvent,
  other: StudioDraftEvent,
): boolean => {
  const pair = findPair(pairs, event, other);
  return pair !== undefined && pair.inferByProximity && pair.syncFieldMirrored;
};

/**
 * Finds the event of the other team that is the closest one of all that may belong to an event. If
 * two are equally close, it is the earlier one and then the one with the first id, whatever the
 * order of the list.
 */
const findClosestCounterpart = (
  events: readonly StudioDraftEvent[],
  origin: StudioDraftEvent,
  pairs: EventPairs,
): StudioDraftEvent | null => {
  const { id, teamSide, periodNumber, videoTimeSec } = origin;
  if (videoTimeSec === null) return null;
  const getDistanceSec = (event: StudioDraftEvent): number =>
    event.videoTimeSec === null
      ? Number.POSITIVE_INFINITY
      : Math.abs(event.videoTimeSec - videoTimeSec);
  const [closest] = events
    .filter(
      (event) =>
        event.teamSide !== teamSide &&
        event.periodNumber === periodNumber &&
        (event.mirroredEventId === null || event.mirroredEventId === id) &&
        getDistanceSec(event) <= ONE_MOMENT_SEC &&
        isInferable(pairs, origin, event),
    )
    .toSorted(
      (a, b) =>
        getDistanceSec(a) - getDistanceSec(b) ||
        (a.videoTimeSec ?? 0) - (b.videoTimeSec ?? 0) ||
        a.id.localeCompare(b.id),
    );
  return closest ?? null;
};

/**
 * Finds the partner of an event by its time. Both have to choose each other: an event that belongs
 * to a closer one must not move together with another one.
 */
const findPartnerByTime = (
  events: readonly StudioDraftEvent[],
  event: StudioDraftEvent,
  pairs: EventPairs,
): StudioDraftEvent | null => {
  const candidate = findClosestCounterpart(events, event, pairs);
  if (!candidate) return null;
  const choice =
    findLinkedPartner(events, candidate) ??
    findClosestCounterpart(events, candidate, pairs);
  return choice?.id === event.id ? candidate : null;
};

/**
 * Finds the event of the other team that belongs to the same action.
 *
 * @param pairs - Event definition pairs of the match.
 */
export const findSpatialPartner = (
  events: readonly StudioDraftEvent[],
  event: StudioDraftEvent,
  pairs: EventPairs,
): StudioDraftEvent | null =>
  findLinkedPartner(events, event) ?? findPartnerByTime(events, event, pairs);

// ------------------------------------------------------------------ changes

const mirrorCoordinate = (value: number | null): number | null => {
  const rounded = roundCoordinate(value);
  return rounded === null ? null : MAX_COORDINATE - rounded;
};

const hasShotLocation = ({
  shotLocationX,
  shotLocationY,
}: StudioDraftEvent): boolean =>
  shotLocationX !== null || shotLocationY !== null;

const getFieldChanges = ({ locationX, locationY }: SpatialChanges) =>
  locationX !== undefined && locationY !== undefined
    ? assignLocation(mirrorCoordinate(locationX), mirrorCoordinate(locationY))
    : {};

/** TTA only stores the shot location of a shot, but one that is already there can be removed. */
const getShotChanges = (
  partner: StudioDraftEvent,
  { shotLocationX, shotLocationY }: SpatialChanges,
): SpatialChanges => {
  if (shotLocationX === undefined || shotLocationY === undefined) return {};
  const isCleared = shotLocationX === null && shotLocationY === null;
  return partner.isShot || (isCleared && hasShotLocation(partner))
    ? assignShotLocation(shotLocationX, shotLocationY)
    : {};
};

/**
 * What a new place of an event means for its partner; empty if that keeps its own place.
 *
 * @param pairs - Event definition pairs of the match.
 */
export const getPartnerChanges = (
  event: StudioDraftEvent,
  partner: StudioDraftEvent,
  changes: SpatialChanges,
  pairs: EventPairs,
): SpatialChanges => {
  const pair = findPair(pairs, event, partner);
  return {
    ...(pair?.syncFieldMirrored && getFieldChanges(changes)),
    ...(pair?.syncShotLocation && getShotChanges(partner, changes)),
  };
};

/**
 * Places an event, and its partner together with it, so that both are taken back in one step.
 *
 * @param partner - `null` to leave the other team alone.
 * @param pairs - Event definition pairs of the match.
 */
export const placeEvent = (
  content: ReviewContent,
  event: StudioDraftEvent,
  changes: SpatialChanges,
  partner: StudioDraftEvent | null,
  pairs: EventPairs,
): ReviewContent => {
  const placed = editEvent(content, event.id, changes);
  return partner
    ? editEvent(
        placed,
        partner.id,
        getPartnerChanges(event, partner, changes, pairs),
      )
    : placed;
};

// ------------------------------------------------------------------ status

export interface SpatialSyncInput {
  map: SpatialMap;
  event: StudioDraftEvent;
  partner: StudioDraftEvent | null;
  /** Event definition pairs of the match. */
  pairs: EventPairs;
  /** Whether the reviewer wants both events to be placed together. */
  isEnabled: boolean;
  labelEvent: EventLabeler;
}

/** Tells why a map does not concern the partner; `null` if both events share their place on it. */
const describeIndependence = (
  map: SpatialMap,
  pair: StudioEventDefinitionPair | undefined,
): string | null => {
  if (!pair) return "keeps its own position.";
  const { syncFieldMirrored, syncShotLocation } = pair;
  if (!syncFieldMirrored && !syncShotLocation) {
    return "is never synced: the positions of these two events are independent.";
  }
  if (map === "field") {
    return syncFieldMirrored ? null : "keeps its own field position.";
  }
  return syncShotLocation ? null : "keeps its own shot location.";
};

/** Tells what a click on a map does to the event of the other team. */
export const describeSpatialSync = ({
  map,
  event,
  partner,
  pairs,
  isEnabled,
  labelEvent,
}: SpatialSyncInput): string => {
  if (!partner) return "The other team has no paired event.";
  const name = `${describeEvent(partner, labelEvent)} of the other team`;
  const independence = describeIndependence(
    map,
    findPair(pairs, event, partner),
  );
  if (independence) return `${name} ${independence}`;
  if (map === "goal" && !partner.isShot) {
    return `${name} is no shot in this match, so it gets no shot location.`;
  }
  if (!isEnabled) return `${name} will not be updated.`;
  return map === "field"
    ? `${name} will be updated to the mirrored position.`
    : `${name} will be updated to the same shot location.`;
};
