import type {
  CapColor,
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioDraftTimeAnchor,
  StudioEventDefinition,
  TeamSide,
  TimeAnchorType,
} from "../types/studioEngineTypes";
import { isScoringDefinition } from "./eventDefinitionRules";

/** Changes of the final review. None of them modifies its input, so every step can be undone. */

/** Coordinates are percentages of the field or of the shot map. */
export const MAX_COORDINATE = 100;
/** Two decimal places, the precision in which TTA stores a coordinate. */
const COORDINATE_FACTOR = 100;
const MANUAL_PROMPT_CODE = "MANUAL";

/** Doubts of the engine that the review shows or that a change settles. */
export const REVIEW_REASONS = {
  outsideCoverage: "OUTSIDE_VIDEO_COVERAGE",
  interpolatedTime: "PROTOCOL_TIME_INTERPOLATED",
  rosterHint: "MATCHES_UNPLACED_ROSTER_HINT",
} as const;

/** They say that the time of an event is only an estimate. */
const ESTIMATED_TIME_REASONS: ReadonlySet<string> = new Set([
  REVIEW_REASONS.outsideCoverage,
  REVIEW_REASONS.interpolatedTime,
]);

/** Fields of the match as they stand in the form; they are checked before publishing. */
export interface MatchFields {
  homeScore: string;
  guestScore: string;
  temperature: string;
  reviewVideoUrl: string;
  normalizeTime: boolean;
}

/** Everything that the reviewer can change. */
export interface ReviewContent {
  events: StudioDraftEvent[];
  timeAnchors: StudioDraftTimeAnchor[];
  /** Only the changed fields; the others follow the protocol and the match snapshot. */
  matchFields: Partial<MatchFields>;
}

/** A moment of the review video, ready to be stored in an event or an anchor. */
export interface ReviewMoment {
  periodNumber: number;
  videoTimeSec: number;
  timestamp: string;
}

type EventChanges = Partial<StudioDraftEvent>;
type AnchorChanges = Partial<StudioDraftTimeAnchor>;

const updateItem = <T extends { id: string }>(
  items: readonly T[],
  id: string,
  changes: Partial<T>,
): T[] =>
  items.map((item) => (item.id === id ? { ...item, ...changes } : item));

// ------------------------------------------------------------------ content

/** The draft as the engine has made it. */
export const getDraftContent = ({
  events,
  timeAnchors,
}: StudioAnalysisDraft): ReviewContent => ({
  events,
  timeAnchors,
  matchFields: {},
});

/**
 * Changes fields of the match.
 *
 * @param defaults - A field that gets its default value back is no longer a change.
 */
export const editMatchFields = (
  content: ReviewContent,
  changes: Partial<MatchFields>,
  defaults: MatchFields,
): ReviewContent => ({
  ...content,
  matchFields: Object.fromEntries(
    Object.entries({ ...content.matchFields, ...changes }).filter(
      ([name, value]) => value !== defaults[name as keyof MatchFields],
    ),
  ),
});

export const editEvent = (
  content: ReviewContent,
  eventId: string,
  changes: EventChanges,
): ReviewContent => ({
  ...content,
  events: updateItem(content.events, eventId, changes),
});

export const addEvent = (
  content: ReviewContent,
  event: StudioDraftEvent,
): ReviewContent => ({ ...content, events: [...content.events, event] });

/** Deletes events; the other team's event of a deleted one stays and stands alone. */
export const deleteEvents = (
  content: ReviewContent,
  eventIds: readonly string[],
): ReviewContent => ({
  ...content,
  events: content.events
    .filter(({ id }) => !eventIds.includes(id))
    .map((event) =>
      event.mirroredEventId !== null && eventIds.includes(event.mirroredEventId)
        ? { ...event, mirroredEventId: null }
        : event,
    ),
});

export const editAnchor = (
  content: ReviewContent,
  anchorId: string,
  changes: AnchorChanges,
): ReviewContent => ({
  ...content,
  timeAnchors: updateItem(content.timeAnchors, anchorId, changes),
});

export const addAnchor = (
  content: ReviewContent,
  anchor: StudioDraftTimeAnchor,
): ReviewContent => ({
  ...content,
  timeAnchors: [...content.timeAnchors, anchor],
});

export const deleteAnchor = (
  content: ReviewContent,
  anchorId: string,
): ReviewContent => ({
  ...content,
  timeAnchors: content.timeAnchors.filter(({ id }) => id !== anchorId),
});

// ------------------------------------------------------------------ changes of an event

/** Player who can be named in an event. */
export interface EventPlayerRef {
  lineupId: string;
  capNumber: number;
}

/** Names the player of an event, which also ends its review. */
export const assignPlayer = ({
  lineupId,
  capNumber,
}: EventPlayerRef): EventChanges => ({
  matchLineupId: lineupId,
  resolvedCapNumber: capNumber,
  needsReview: false,
});

/** Describes that change for `undo`. */
export const getPlayerLabel = ({
  capNumber,
}: Pick<EventPlayerRef, "capNumber">): string => `Player #${capNumber}`;

export const CONFIRM_LABEL = "Confirm";
/** Accepts an event as it is. */
export const CONFIRM_CHANGE: EventChanges = { needsReview: false };

/** Marks what led to a goal; the goal itself is only known from the analysis. */
export const assignLeadToGoal = (isLeadToGoal: boolean): EventChanges =>
  isLeadToGoal ? { isLeadToGoal } : { isLeadToGoal, leadsToEventId: null };

/** Turns an event into another action. A goal is no longer what led to one. */
export const assignDefinition = (
  definition: StudioEventDefinition,
): EventChanges => ({
  eventDefinitionId: definition.id,
  eventName: definition.name,
  isPositive: definition.isPositive,
  isShot: definition.isShot,
  isTeamEvent: definition.isTeamEvent,
  ...(isScoringDefinition(definition) && assignLeadToGoal(false)),
});

/**
 * Tells whether an event can move to a moment. The clean time of a protocol event belongs to its
 * period, so the event cannot leave it.
 */
export const canMoveEvent = (
  { isNormalizedTimeLocked, periodNumber }: StudioDraftEvent,
  moment: Pick<ReviewMoment, "periodNumber">,
): boolean => !isNormalizedTimeLocked || periodNumber === moment.periodNumber;

/** Moves an event to a moment of the video, so its time is no longer an estimate. */
export const assignMoment = (
  { reviewReasons }: StudioDraftEvent,
  { periodNumber, videoTimeSec, timestamp }: ReviewMoment,
): EventChanges => ({
  periodNumber,
  videoTimeSec,
  eventTimestamp: timestamp,
  reviewReasons: reviewReasons.filter(
    (reason) => !ESTIMATED_TIME_REASONS.has(reason),
  ),
});

/** Brings a coordinate into the range and the precision that TTA accepts. */
export const roundCoordinate = (value: number | null): number | null =>
  value === null
    ? null
    : Math.round(
        Math.min(Math.max(value, 0), MAX_COORDINATE) * COORDINATE_FACTOR,
      ) / COORDINATE_FACTOR;

export const assignLocation = (
  x: number | null,
  y: number | null,
): EventChanges => ({
  locationX: roundCoordinate(x),
  locationY: roundCoordinate(y),
});

export const assignShotLocation = (
  x: number | null,
  y: number | null,
): EventChanges => ({
  shotLocationX: roundCoordinate(x),
  shotLocationY: roundCoordinate(y),
});

// ------------------------------------------------------------------ new items

export interface ManualEventInput {
  definition: StudioEventDefinition;
  teamSide: TeamSide;
  teamId: string;
  capColor: CapColor;
  player: EventPlayerRef;
  isLeadToGoal: boolean;
  moment: ReviewMoment;
}

/** Event that the reviewer has seen and the analysis has missed. */
export const createManualEvent = ({
  definition,
  teamSide,
  teamId,
  capColor,
  player,
  isLeadToGoal,
  moment,
}: ManualEventInput): StudioDraftEvent => ({
  id: crypto.randomUUID(),
  promptCode: MANUAL_PROMPT_CODE,
  periodNumber: moment.periodNumber,
  videoTimeSec: moment.videoTimeSec,
  eventTimestamp: moment.timestamp,
  isLeadToGoal,
  leadsToEventId: null,
  candidateLineupIds: [],
  actorBboxNormalized: null,
  poolZoneHint: null,
  eventConfidence: 1,
  capConfidence: null,
  reviewReasons: [],
  locationX: null,
  locationY: null,
  shotLocationX: null,
  shotLocationY: null,
  teamSide,
  teamId,
  source: "visual",
  normalizedMatchTimeSec: null,
  isNormalizedTimeLocked: false,
  capColor,
  mirroredEventId: null,
  protocolRowIndex: null,
  actionCode: null,
  hasCropSheet: false,
  hasRetryCropSheet: false,
  eventDefinitionId: definition.id,
  eventName: definition.name,
  isPositive: definition.isPositive,
  isShot: definition.isShot,
  isTeamEvent: definition.isTeamEvent,
  matchLineupId: player.lineupId,
  resolvedCapNumber: player.capNumber,
  needsReview: false,
  ...(isScoringDefinition(definition) && assignLeadToGoal(false)),
});

/** Border of a period or a stoppage that the reviewer has seen. */
export const createManualAnchor = (
  type: TimeAnchorType,
  moment: ReviewMoment,
): StudioDraftTimeAnchor => ({
  id: crypto.randomUUID(),
  type,
  ...moment,
  confidence: 1,
  needsReview: false,
  evidence: null,
  stoppageReason: null,
});

/** Moves an anchor within its period, which also ends its review. */
export const assignAnchorMoment = ({
  videoTimeSec,
  timestamp,
}: ReviewMoment): AnchorChanges => ({
  videoTimeSec,
  timestamp,
  needsReview: false,
});
