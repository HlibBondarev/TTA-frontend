import type { PlayerPresence, TimeAnchor } from "../db/ttaDatabase";

export interface CalculatedPeriodState {
  isPeriodActive: boolean;
  isInsideStoppage: boolean;
  isPeriodEnded: boolean;
  /** Timestamp of the StoppageStart anchor of the active stoppage, or null. */
  stoppageStartedAt: string | null;
}

export const PERIOD_START_ANCHOR_TYPE = 0;
export const PERIOD_END_ANCHOR_TYPE = 1;
export const STOPPAGE_START_ANCHOR_TYPE = 2;
export const STOPPAGE_END_ANCHOR_TYPE = 3;

const compareAnchorsChronologically = (
  a: TimeAnchor,
  b: TimeAnchor,
): number => {
  if (a.sequenceNumber !== b.sequenceNumber) {
    return a.sequenceNumber - b.sequenceNumber;
  }
  return a.timestamp.localeCompare(b.timestamp);
};

/**
 * Calculates period flags from a list of period time anchors according to state machine transition rules.
 */
export const calculatePeriodState = (
  anchors: readonly TimeAnchor[],
): CalculatedPeriodState => {
  let isStarted = false;
  let isEnded = false;
  let isStoppageActive = false;
  let stoppageStartedAt: string | null = null;

  const sortedAnchors = [...anchors].sort(compareAnchorsChronologically);

  for (const anchor of sortedAnchors) {
    switch (anchor.type) {
      case PERIOD_START_ANCHOR_TYPE:
        isStarted = true;
        isEnded = false;
        stoppageStartedAt = null;
        break;
      case PERIOD_END_ANCHOR_TYPE:
        isStarted = false;
        isEnded = true;
        isStoppageActive = false;
        stoppageStartedAt = null;
        break;
      case STOPPAGE_START_ANCHOR_TYPE:
        if (isStarted && !isEnded) {
          isStoppageActive = true;
          stoppageStartedAt = anchor.timestamp;
        }
        break;
      case STOPPAGE_END_ANCHOR_TYPE:
        if (isStarted && !isEnded) {
          isStoppageActive = false;
          stoppageStartedAt = null;
        }
        break;
      default:
        break;
    }
  }

  return {
    isPeriodActive: isStarted && !isEnded,
    isInsideStoppage: isStoppageActive,
    isPeriodEnded: isEnded,
    stoppageStartedAt,
  };
};

const groupAnchorsByPeriod = (
  anchors: readonly TimeAnchor[],
): Map<number, TimeAnchor[]> => {
  const byPeriod = new Map<number, TimeAnchor[]>();
  for (const anchor of anchors) {
    const periodAnchors = byPeriod.get(anchor.periodNumber) ?? [];
    periodAnchors.push(anchor);
    byPeriod.set(anchor.periodNumber, periodAnchors);
  }
  return byPeriod;
};

/**
 * Resolves the completed periods of one team's timeline. A period is completed
 * when its anchors evaluate to `isPeriodEnded === true` and none of the given
 * presences of that period is still open (`timeOut` missing).
 *
 * `anchors` must be scoped to a single `(matchId, teamId)` timeline and
 * `presences` to the lineups of that match.
 */
export const resolveCompletedPeriods = (
  anchors: readonly TimeAnchor[],
  presences: readonly PlayerPresence[],
): Set<number> => {
  const periodsWithOpenPresence = new Set(
    presences.filter((p) => !p.timeOut).map((p) => p.periodNumber),
  );

  const completedPeriods = new Set<number>();
  for (const [periodNumber, periodAnchors] of groupAnchorsByPeriod(anchors)) {
    if (
      calculatePeriodState(periodAnchors).isPeriodEnded &&
      !periodsWithOpenPresence.has(periodNumber)
    ) {
      completedPeriods.add(periodNumber);
    }
  }
  return completedPeriods;
};
