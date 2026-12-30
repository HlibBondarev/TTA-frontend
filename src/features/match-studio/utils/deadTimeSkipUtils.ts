import type {
  OffCameraSubstitutionWarning,
  StoppageReason,
  StudioDraftEvent,
  StudioDraftTimeAnchor,
  StudioEventDefinition,
} from "../types/studioEngineTypes";
import {
  indexDefinitions,
  isConcededDefinition,
  isScoringDefinition,
  type DefinitionIndex,
} from "./eventDefinitionRules";
import { isProtocolEvent } from "./reviewTimelineUtils";
import { getStoppagesByPeriod, type PeriodBounds } from "./videoTimeUtils";

/** Parts of the review video without play, and the places that are worth a jump. */

/** Skips and jumps end this long before the moment itself, so that it can be seen coming. */
export const LEAD_SEC = 3;
/** Playback that has just passed a warning still counts as being at it. */
const AT_WARNING_SEC = 1;
/** Seeks are not perfectly exact, so the warning that was just jumped to is not the next one. */
const SEEK_TOLERANCE_SEC = 0.05;
/**
 * A whistle further away than this belongs to something else. A goal has its whistle within 5
 * seconds, but the engine may have estimated the time of a protocol event.
 */
const MAX_WHISTLE_DISTANCE_SEC = 20;

export interface DeadInterval {
  startSec: number;
  endSec: number;
  /** Where the playback goes on after a skip; the start if the interval is too short for one. */
  resumeSec: number;
}

export interface JumpTarget {
  id: string;
  label: string;
  /** Explains where exactly the jump leads. */
  title: string;
  periodNumber: number;
  timeSec: number;
}

const getLeadInSec = (startSec: number, endSec: number): number =>
  Math.max(startSec, endSec - LEAD_SEC);

// ------------------------------------------------------------------ dead time

/** Stoppages with a known restart and the breaks between the periods, joined and in time order. */
export const getDeadIntervals = (
  anchors: readonly StudioDraftTimeAnchor[],
  periods: readonly PeriodBounds[],
): DeadInterval[] => {
  const stoppages = [...getStoppagesByPeriod(anchors).values()].flat();
  const breaks = periods.slice(1).map(({ startSec }, index) => ({
    startSec: periods[index].endSec,
    endSec: startSec,
  }));
  const joined: { startSec: number; endSec: number }[] = [];
  const intervals = [...stoppages, ...breaks]
    .filter(
      ({ startSec, endSec }) => startSec < endSec && Number.isFinite(endSec),
    )
    .toSorted((a, b) => a.startSec - b.startSec);
  for (const { startSec, endSec } of intervals) {
    const last = joined.at(-1);
    if (last && startSec <= last.endSec) {
      last.endSec = Math.max(last.endSec, endSec);
    } else {
      joined.push({ startSec, endSec });
    }
  }
  return joined.map(({ startSec, endSec }) => ({
    startSec,
    endSec,
    resumeSec: getLeadInSec(startSec, endSec),
  }));
};

const isInside = (
  { startSec, endSec }: DeadInterval,
  timeSec: number,
): boolean => startSec <= timeSec && timeSec < endSec;

export const findDeadInterval = (
  intervals: readonly DeadInterval[],
  timeSec: number,
): DeadInterval | null =>
  intervals.find((interval) => isInside(interval, timeSec)) ?? null;

/**
 * Keeps a dead interval that somebody chose to watch until the playback leaves it. The times
 * decide, so the choice also survives when a new draft creates the intervals again.
 */
export const keepWatchedInterval = (
  watched: DeadInterval | null,
  timeSec: number,
): DeadInterval | null =>
  watched !== null && isInside(watched, timeSec) ? watched : null;

/** Where "Skip Dead Time" moves the playback; `null` if it goes on as it is. */
export const getSkipTargetSec = (
  intervals: readonly DeadInterval[],
  timeSec: number,
  watched: DeadInterval | null,
): number | null => {
  if (keepWatchedInterval(watched, timeSec)) return null;
  const interval = findDeadInterval(intervals, timeSec);
  return interval && timeSec < interval.resumeSec ? interval.resumeSec : null;
};

// ------------------------------------------------------------------ jumps

export const getPeriodTargets = (
  periods: readonly PeriodBounds[],
): JumpTarget[] =>
  periods.map(({ periodNumber, startSec }) => ({
    id: `period-${periodNumber}`,
    label: `P${periodNumber}`,
    title: `Jumps to the start of period ${periodNumber}`,
    periodNumber,
    timeSec: startSec,
  }));

/** Breaks in which teams usually change players. */
type BreakKind = Extract<StoppageReason, "goal" | "timeout">;

const BREAK_LABELS: Readonly<Record<BreakKind, string>> = {
  goal: "Goal",
  timeout: "Timeout",
};

interface MatchBreak {
  id: string;
  kind: BreakKind;
  periodNumber: number;
  startSec: number;
}

interface WhistledBreak extends MatchBreak {
  /** Infinite when the restart was not seen. */
  endSec: number;
}

const isBreakKind = (reason: StoppageReason | null): reason is BreakKind =>
  reason === "goal" || reason === "timeout";

/** Goals and timeouts after which the video analysis has noticed that the play stood still. */
const getWhistledBreaks = (
  anchors: readonly StudioDraftTimeAnchor[],
): WhistledBreak[] =>
  [...getStoppagesByPeriod(anchors)].flatMap(([periodNumber, stoppages]) =>
    stoppages.flatMap(({ startSec, endSec, reason }) =>
      isBreakKind(reason)
        ? [
            {
              id: `restart-${periodNumber}-${startSec}`,
              kind: reason,
              periodNumber,
              startSec,
              endSec,
            },
          ]
        : [],
    ),
  );

/** Tells whether the goal is listed for the team that has scored it as well. */
const hasScorerEvent = (
  conceded: StudioDraftEvent,
  events: readonly StudioDraftEvent[],
  definitionsById: DefinitionIndex,
): boolean =>
  events.some(({ id, eventDefinitionId, mirroredEventId }) => {
    const isLinked =
      id === conceded.mirroredEventId || mirroredEventId === conceded.id;
    if (!isLinked) return false;
    const definition = definitionsById.get(eventDefinitionId);
    return definition?.isPositive === true && isScoringDefinition(definition);
  });

/**
 * What a protocol event says about a break; `null` if it says nothing. Both teams have an event of
 * the same goal, so a conceded one only counts if the draft leaves out the team that has scored.
 * Nobody else has an event of an own goal. An event with a score is a goal even if it belongs to
 * the whole team; any other event of a whole team is a timeout.
 */
const getBreakKind = (
  event: StudioDraftEvent,
  events: readonly StudioDraftEvent[],
  definitionsById: DefinitionIndex,
): BreakKind | null => {
  if (!isProtocolEvent(event)) return null;
  const definition = definitionsById.get(event.eventDefinitionId);
  if (definition && isScoringDefinition(definition)) {
    const isRepeated =
      isConcededDefinition(definition) &&
      hasScorerEvent(event, events, definitionsById);
    return isRepeated ? null : "goal";
  }
  return event.isTeamEvent || definition?.isTeamEvent ? "timeout" : null;
};

/** Goals and timeouts of the protocol that the recording shows. */
const getProtocolBreaks = (
  events: readonly StudioDraftEvent[],
  definitionsById: DefinitionIndex,
): MatchBreak[] =>
  events.flatMap((event) => {
    const { id, periodNumber, videoTimeSec } = event;
    const kind = getBreakKind(event, events, definitionsById);
    return kind && videoTimeSec !== null
      ? [{ id: `protocol-${id}`, kind, periodNumber, startSec: videoTimeSec }]
      : [];
  });

/**
 * Leaves out the breaks that a whistle belongs to. The closest ones are matched first and every
 * whistle counts once, so two goals in a row stay two goals.
 */
const withoutWhistled = (
  breaks: readonly MatchBreak[],
  whistled: readonly WhistledBreak[],
): MatchBreak[] => {
  const pairs = breaks
    .flatMap((item) =>
      whistled
        .filter(
          ({ kind, periodNumber }) =>
            kind === item.kind && periodNumber === item.periodNumber,
        )
        .map((whistle) => ({
          item,
          whistle,
          distanceSec: Math.abs(whistle.startSec - item.startSec),
        })),
    )
    .filter(({ distanceSec }) => distanceSec <= MAX_WHISTLE_DISTANCE_SEC)
    .toSorted((a, b) => a.distanceSec - b.distanceSec);
  const matched = new Set<MatchBreak>();
  for (const { item, whistle } of pairs) {
    if (matched.has(item) || matched.has(whistle)) continue;
    matched.add(item);
    matched.add(whistle);
  }
  return breaks.filter((item) => !matched.has(item));
};

const toRestartTarget = ({
  id,
  kind,
  periodNumber,
  startSec,
  endSec,
}: WhistledBreak): JumpTarget => {
  const hasRestart = Number.isFinite(endSec);
  return {
    id,
    label: BREAK_LABELS[kind],
    title: hasRestart
      ? `Jumps to ${LEAD_SEC} seconds before the restart`
      : `Jumps to the ${kind} whistle, because its restart was not found`,
    periodNumber,
    timeSec: hasRestart ? getLeadInSec(startSec, endSec) : startSec,
  };
};

const toProtocolTarget = ({
  id,
  kind,
  periodNumber,
  startSec,
}: MatchBreak): JumpTarget => ({
  id,
  label: BREAK_LABELS[kind],
  title: `Jumps to the ${kind} of the protocol, because no stoppage was found for it`,
  periodNumber,
  timeSec: startSec,
});

/**
 * Jumps to the goals and timeouts of the match: to shortly before the play goes on, or to the
 * moment itself if nobody knows when that was.
 *
 * @param events - Events of the draft. The protocol also knows goals and timeouts for which the
 *   video analysis has found no stoppage.
 * @param definitions - Event definitions of the match, which tell what a goal or a timeout is.
 */
export const getRestartTargets = (
  anchors: readonly StudioDraftTimeAnchor[],
  events: readonly StudioDraftEvent[],
  definitions: readonly StudioEventDefinition[],
): JumpTarget[] => {
  const whistled = getWhistledBreaks(anchors);
  const protocolBreaks = getProtocolBreaks(
    events,
    indexDefinitions(definitions),
  );
  return [
    ...whistled.map(toRestartTarget),
    ...withoutWhistled(protocolBreaks, whistled).map(toProtocolTarget),
  ].toSorted((a, b) => a.timeSec - b.timeSec);
};

/** Where to start watching what a warning or a hint is about. */
export const getWarningSeekSec = ({
  videoTimeSec,
}: Pick<OffCameraSubstitutionWarning, "videoTimeSec">): number =>
  getLeadInSec(0, videoTimeSec);

/** Finds the warning before or after the playback; the warnings must be in time order. */
export const findNeighborWarning = (
  warnings: readonly OffCameraSubstitutionWarning[],
  timeSec: number,
  direction: "previous" | "next",
): OffCameraSubstitutionWarning | undefined =>
  direction === "next"
    ? warnings.find(
        (warning) => getWarningSeekSec(warning) > timeSec + SEEK_TOLERANCE_SEC,
      )
    : warnings.findLast(
        (warning) => getWarningSeekSec(warning) < timeSec - AT_WARNING_SEC,
      );
