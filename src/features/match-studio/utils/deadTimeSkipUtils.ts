import type {
  OffCameraSubstitutionWarning,
  StoppageReason,
  StudioDraftTimeAnchor,
} from "../types/studioEngineTypes";
import { getStoppagesByPeriod, type PeriodBounds } from "./videoTimeUtils";

/** Parts of the review video without play, and the places that are worth a jump. */

/** Skips and jumps end this long before the moment itself, so that it can be seen coming. */
export const LEAD_SEC = 3;
/** Playback that has just passed a warning still counts as being at it. */
const AT_WARNING_SEC = 1;
/** Seeks are not perfectly exact, so the warning that was just jumped to is not the next one. */
const SEEK_TOLERANCE_SEC = 0.05;

export interface DeadInterval {
  startSec: number;
  endSec: number;
  /** Where the playback goes on after a skip; the start if the interval is too short for one. */
  resumeSec: number;
}

export interface JumpTarget {
  id: string;
  label: string;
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
    periodNumber,
    timeSec: startSec,
  }));

/** Stoppages in which teams usually change players. */
const RESTART_LABELS: Readonly<Partial<Record<StoppageReason, string>>> = {
  goal: "Goal",
  timeout: "Timeout",
};

/** Shortly before the play goes on after a goal or a timeout. */
export const getRestartTargets = (
  anchors: readonly StudioDraftTimeAnchor[],
): JumpTarget[] =>
  [...getStoppagesByPeriod(anchors)]
    .flatMap(([periodNumber, stoppages]) =>
      stoppages.map(({ startSec, endSec, reason }) => ({
        id: `restart-${periodNumber}-${startSec}`,
        label: (reason && RESTART_LABELS[reason]) ?? "",
        periodNumber,
        timeSec: getLeadInSec(startSec, endSec),
      })),
    )
    .filter(({ label, timeSec }) => label !== "" && Number.isFinite(timeSec))
    .toSorted((a, b) => a.timeSec - b.timeSec);

/** Where to start watching what a warning is about. */
export const getWarningSeekSec = ({
  videoTimeSec,
}: OffCameraSubstitutionWarning): number => getLeadInSec(0, videoTimeSec);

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
