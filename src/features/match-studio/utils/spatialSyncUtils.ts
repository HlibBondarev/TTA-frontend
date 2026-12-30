import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS as IDS } from "./eventDefinitionIds";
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
 */

export type SpatialMap = "field" | "goal";

type EventPair = readonly [string, string];
type SpatialChanges = Pick<
  Partial<StudioDraftEvent>,
  "locationX" | "locationY" | "shotLocationX" | "shotLocationY"
>;

/** Both events tell where the same shot went. */
const SHOT_MAP_PAIRS: readonly EventPair[] = [
  [IDS.goal, IDS.goalConceded],
  [IDS.shotOnGoal, IDS.save],
  [IDS.penaltyMissed, IDS.save],
];
/** Both players are at the same place. */
const FIELD_PAIRS: readonly EventPair[] = [
  ...SHOT_MAP_PAIRS,
  [IDS.penaltyCommitted, IDS.penaltyEarned],
  [IDS.exclusion, IDS.exclusionEarned],
  [IDS.sprintWon, IDS.sprintLost],
  [IDS.turnover, IDS.steal],
];
/** The blocking player may be far from the shooter, so these two are never placed together. */
const BLOCK_EVENT_IDS: ReadonlySet<string> = new Set([
  IDS.shotBlocked,
  IDS.fieldBlock,
]);

/** The video reports a steal and the turnover that it caused as two actions without a link. */
const POSSESSION_COUNTERPARTS: Readonly<Partial<Record<string, string>>> = {
  [IDS.steal]: IDS.turnover,
  [IDS.turnover]: IDS.steal,
};
const ONE_MOMENT_SEC = 2;

const isPair = (
  pairs: readonly EventPair[],
  { eventDefinitionId: first }: StudioDraftEvent,
  { eventDefinitionId: second }: StudioDraftEvent,
): boolean =>
  pairs.some((pair) => pair.includes(first) && pair.includes(second)) &&
  first !== second;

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
 * Finds the turnover that is the closest one to a steal, or the other way round. If two are equally
 * close, it is the earlier one and then the one with the first id, whatever the order of the list.
 */
const findClosestCounterpart = (
  events: readonly StudioDraftEvent[],
  { id, eventDefinitionId, teamSide, periodNumber, videoTimeSec }: StudioDraftEvent,
): StudioDraftEvent | null => {
  const counterpartId = POSSESSION_COUNTERPARTS[eventDefinitionId];
  if (!counterpartId || videoTimeSec === null) return null;
  const getDistanceSec = (event: StudioDraftEvent): number =>
    event.videoTimeSec === null
      ? Number.POSITIVE_INFINITY
      : Math.abs(event.videoTimeSec - videoTimeSec);
  const [closest] = events
    .filter(
      (event) =>
        event.eventDefinitionId === counterpartId &&
        event.teamSide !== teamSide &&
        event.periodNumber === periodNumber &&
        (event.mirroredEventId === null || event.mirroredEventId === id) &&
        getDistanceSec(event) <= ONE_MOMENT_SEC,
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
 * Finds the steal of a turnover, or the turnover of a steal, by its time. Both have to choose each
 * other: a turnover that belongs to a closer steal must not move together with another one.
 */
const findPossessionPartner = (
  events: readonly StudioDraftEvent[],
  event: StudioDraftEvent,
): StudioDraftEvent | null => {
  const candidate = findClosestCounterpart(events, event);
  if (!candidate) return null;
  const choice =
    findLinkedPartner(events, candidate) ??
    findClosestCounterpart(events, candidate);
  return choice?.id === event.id ? candidate : null;
};

/** Finds the event of the other team that belongs to the same action. */
export const findSpatialPartner = (
  events: readonly StudioDraftEvent[],
  event: StudioDraftEvent,
): StudioDraftEvent | null =>
  findLinkedPartner(events, event) ?? findPossessionPartner(events, event);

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

const getFieldChanges = (
  event: StudioDraftEvent,
  partner: StudioDraftEvent,
  { locationX, locationY }: SpatialChanges,
): SpatialChanges =>
  locationX !== undefined &&
  locationY !== undefined &&
  isPair(FIELD_PAIRS, event, partner)
    ? assignLocation(mirrorCoordinate(locationX), mirrorCoordinate(locationY))
    : {};

/** TTA only stores the shot location of a shot, but one that is already there can be removed. */
const getShotChanges = (
  event: StudioDraftEvent,
  partner: StudioDraftEvent,
  { shotLocationX, shotLocationY }: SpatialChanges,
): SpatialChanges => {
  if (
    shotLocationX === undefined ||
    shotLocationY === undefined ||
    !isPair(SHOT_MAP_PAIRS, event, partner)
  ) {
    return {};
  }
  const isCleared = shotLocationX === null && shotLocationY === null;
  return partner.isShot || (isCleared && hasShotLocation(partner))
    ? assignShotLocation(shotLocationX, shotLocationY)
    : {};
};

/** What a new place of an event means for its partner; empty if that keeps its own place. */
export const getPartnerChanges = (
  event: StudioDraftEvent,
  partner: StudioDraftEvent,
  changes: SpatialChanges,
): SpatialChanges => ({
  ...getFieldChanges(event, partner, changes),
  ...getShotChanges(event, partner, changes),
});

/**
 * Places an event, and its partner together with it, so that both are taken back in one step.
 *
 * @param partner - `null` to leave the other team alone.
 */
export const placeEvent = (
  content: ReviewContent,
  event: StudioDraftEvent,
  changes: SpatialChanges,
  partner: StudioDraftEvent | null,
): ReviewContent => {
  const placed = editEvent(content, event.id, changes);
  return partner
    ? editEvent(placed, partner.id, getPartnerChanges(event, partner, changes))
    : placed;
};

// ------------------------------------------------------------------ status

export interface SpatialSyncInput {
  map: SpatialMap;
  event: StudioDraftEvent;
  partner: StudioDraftEvent | null;
  /** Whether the reviewer wants both events to be placed together. */
  isEnabled: boolean;
}

/** Tells what a click on a map does to the event of the other team. */
export const describeSpatialSync = ({
  map,
  event,
  partner,
  isEnabled,
}: SpatialSyncInput): string => {
  if (BLOCK_EVENT_IDS.has(event.eventDefinitionId)) {
    return "Shot Blocked and Field Block are never synced: their field positions stay independent, because the block may happen far from the shot.";
  }
  if (!partner) return "The other team has no paired event.";
  const name = describeEvent(partner);
  if (!isPair(map === "field" ? FIELD_PAIRS : SHOT_MAP_PAIRS, event, partner)) {
    return `${name} of the other team keeps its own position.`;
  }
  if (map === "goal" && !partner.isShot) {
    return `${name} of the other team is no shot in this match, so it gets no shot location.`;
  }
  if (!isEnabled) return `${name} of the other team will not be updated.`;
  return map === "field"
    ? `${name} of the other team will be updated to the mirrored position.`
    : `${name} of the other team will be updated to the same shot location.`;
};
