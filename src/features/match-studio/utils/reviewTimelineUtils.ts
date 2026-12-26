import type { StudioDraftEvent, TeamSide } from "../types/studioEngineTypes";
import { getEventLabel } from "./eventDefinitionIds";
import { parseTimestampUs } from "./videoTimeUtils";

/** Order, filters and jumps of the event list in the final review. */

export type ReviewStatusFilter = "all" | "needs_review" | "unresolved";

export interface EventFilter {
  status: ReviewStatusFilter;
  /** `null` for both teams. */
  teamSide: TeamSide | null;
  /** `null` for all periods. */
  periodNumber: number | null;
}

export const NO_FILTER: EventFilter = {
  status: "all",
  teamSide: null,
  periodNumber: null,
};

const compareOptional = (a: number | null, b: number | null): number =>
  (a ?? Number.MAX_VALUE) - (b ?? Number.MAX_VALUE);

/** Match order; events that the recording does not show have an estimated timestamp as well. */
export const compareEvents = (
  a: StudioDraftEvent,
  b: StudioDraftEvent,
): number =>
  a.periodNumber - b.periodNumber ||
  parseTimestampUs(a.eventTimestamp) - parseTimestampUs(b.eventTimestamp) ||
  compareOptional(a.videoTimeSec, b.videoTimeSec);

/** Names an event in messages, e.g. `Goal #5`. */
export const describeEvent = ({
  eventDefinitionId,
  eventName,
  resolvedCapNumber,
}: StudioDraftEvent): string => {
  const label = getEventLabel(eventDefinitionId, eventName);
  return resolvedCapNumber === null ? label : `${label} #${resolvedCapNumber}`;
};

/** Events that come from the paper protocol, also as the other team sees them. */
export const isProtocolEvent = ({ source }: StudioDraftEvent): boolean =>
  source !== "visual";

const matchesStatus = (
  { needsReview, matchLineupId }: StudioDraftEvent,
  status: ReviewStatusFilter,
): boolean => {
  if (status === "needs_review") return needsReview;
  return status === "all" || matchLineupId === null;
};

export const filterEvents = (
  events: readonly StudioDraftEvent[],
  { status, teamSide, periodNumber }: EventFilter,
): StudioDraftEvent[] =>
  events.filter(
    (event) =>
      matchesStatus(event, status) &&
      (teamSide === null || event.teamSide === teamSide) &&
      (periodNumber === null || event.periodNumber === periodNumber),
  );

/**
 * Finds the next or the previous event that needs a review, going on at the other end of the match.
 *
 * @param events - Events in match order.
 * @param cursor - Event to start from. It may have been deleted or filtered out in the meantime.
 */
export const findReviewNeighbor = (
  events: readonly StudioDraftEvent[],
  cursor: StudioDraftEvent | null,
  direction: "previous" | "next",
): StudioDraftEvent | undefined => {
  const index = events.findIndex(({ id }) => id === cursor?.id);
  const isListed = index >= 0;
  const laterCount = cursor
    ? events.filter((event) => compareEvents(event, cursor) >= 0).length
    : events.length;
  const position = isListed ? index : events.length - laterCount;
  const before = events.slice(0, position);
  const after = events.slice(isListed ? position + 1 : position);
  const current = isListed ? [events[position]] : [];
  const route =
    direction === "next"
      ? [...after, ...before, ...current]
      : [...before.toReversed(), ...after.toReversed(), ...current];
  return route.find(({ needsReview }) => needsReview);
};
