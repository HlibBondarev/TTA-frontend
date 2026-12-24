import type {
  StoppageReason,
  StudioDraftTimeAnchor,
  StudioSegmentMap,
  TimeAnchorType,
} from "../types/studioEngineTypes";
import { appendToGroup } from "./protocolSheet";
import { formatDuration } from "./studioFormatUtils";

/** Times of the review video: its periods and stoppages, timestamps and formats. */

const MS_PER_SECOND = 1000;
const US_PER_MS = 1000;
export const US_PER_SECOND = 1_000_000;
const US_DIGITS = 6;
const TENTHS_PER_SECOND = 10;
/** Seconds of a minute and minutes of an hour. */
const SIXTY = 60;
const MAX_TIME_PARTS = 3;
const WHOLE_PATTERN = /^\d{1,4}$/;
const SECONDS_PATTERN = /^\d{1,6}(?:\.\d{1,3})?$/;

// ------------------------------------------------------------------ timestamps

/**
 * Turns a timestamp of the engine into microseconds since the epoch.
 *
 * `Date` would drop the last three digits, which alone may tell the order of two events. The result
 * is exact, because it stays far below the largest safe integer.
 */
export const parseTimestampUs = (timestamp: string): number => {
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? "";
  const wholeSecondsMs = Date.parse(timestamp.replace(/\.\d+/, ""));
  return (
    wholeSecondsMs * US_PER_MS +
    Number(fraction.padEnd(US_DIGITS, "0").slice(0, US_DIGITS))
  );
};

/** Formats microseconds since the epoch exactly as the engine does. */
const formatTimestampUs = (timeUs: number): string => {
  const fractionUs = timeUs % US_PER_SECOND;
  const [wholeSeconds] = new Date((timeUs - fractionUs) / US_PER_MS)
    .toISOString()
    .split(".");
  return fractionUs === 0
    ? `${wholeSeconds}Z`
    : `${wholeSeconds}.${String(fractionUs).padStart(US_DIGITS, "0")}Z`;
};

/** UTC timestamp of a moment of the review video. */
export const toVideoTimestamp = (
  videoStartUtc: string,
  videoTimeSec: number,
): string =>
  formatTimestampUs(
    parseTimestampUs(videoStartUtc) + Math.round(videoTimeSec * US_PER_SECOND),
  );

/** Rounds a time to milliseconds, the precision in which people and players mark a moment. */
export const roundToMs = (timeSec: number): number =>
  Math.round(timeSec * MS_PER_SECOND) / MS_PER_SECOND;

// ------------------------------------------------------------------ formats

/** Formats a video time with tenths of a second, e.g. `3:24.5` or `1:02:03.0`. */
export const formatVideoTime = (timeSec: number): string => {
  const tenths = Math.round(timeSec * TENTHS_PER_SECOND);
  const wholeSeconds = Math.floor(tenths / TENTHS_PER_SECOND);
  return `${formatDuration(wholeSeconds)}.${tenths % TENTHS_PER_SECOND}`;
};

/** Reads `3:24.5`, `1:02:03` or plain seconds; `null` for anything else. */
export const parseVideoTime = (text: string): number | null => {
  const parts = text.trim().replace(",", ".").split(":");
  const isTime =
    parts.length <= MAX_TIME_PARTS &&
    parts.every((part, index) => {
      const pattern =
        index === parts.length - 1 ? SECONDS_PATTERN : WHOLE_PATTERN;
      // Only the first part may be larger than a minute, e.g. in `75:10` or `204.5`.
      return pattern.test(part) && (index === 0 || Number(part) < SIXTY);
    });
  return isTime
    ? roundToMs(parts.reduce((total, part) => total * SIXTY + Number(part), 0))
    : null;
};

// ------------------------------------------------------------------ periods

/** Where the review video shows one period. */
export interface PeriodBounds {
  periodNumber: number;
  /** Beginning of its recording, which may start long before the game. */
  shownFromSec: number;
  startSec: number;
  endSec: number;
}

const findAnchorSec = (
  anchors: readonly StudioDraftTimeAnchor[],
  periodNumber: number,
  type: TimeAnchorType,
): number | undefined =>
  anchors.findLast(
    (anchor) => anchor.periodNumber === periodNumber && anchor.type === type,
  )?.videoTimeSec;

const getPeriodBoundsOf = (
  periodNumber: number,
  anchors: readonly StudioDraftTimeAnchor[],
  segmentMap: StudioSegmentMap | null,
  videoEndSec: number,
): PeriodBounds => {
  const segments =
    segmentMap?.segments.filter(
      (segment) => segment.periodNumber === periodNumber,
    ) ?? [];
  const recordedFromSec = segments[0]?.stitchedStartSec ?? 0;
  const recordedToSec = segments.at(-1)?.stitchedEndSec ?? videoEndSec;
  const startSec =
    findAnchorSec(anchors, periodNumber, "PeriodStart") ?? recordedFromSec;
  const endSec = Math.min(
    findAnchorSec(anchors, periodNumber, "PeriodEnd") ?? recordedToSec,
    videoEndSec,
  );
  // Anchors that contradict each other tell less than the recording itself.
  const isPlausible = startSec < endSec;
  return {
    periodNumber,
    shownFromSec:
      segments.length > 0 ? Math.min(recordedFromSec, startSec) : startSec,
    startSec: isPlausible ? startSec : recordedFromSec,
    endSec: isPlausible ? endSec : recordedToSec,
  };
};

/**
 * Returns the borders of every period that the review video shows, in playing order.
 *
 * The time anchors of the analysis decide. A border without an anchor is the edge of the recording
 * of the period, so incomplete recordings work as well.
 */
export const getPeriodBounds = (
  anchors: readonly StudioDraftTimeAnchor[],
  segmentMap: StudioSegmentMap | null,
  durationSec: number,
): PeriodBounds[] => {
  const videoEndSec = segmentMap?.totalDurationSec ?? durationSec;
  const numbers = new Set([
    ...(segmentMap?.segments ?? []).map((segment) => segment.periodNumber),
    ...anchors.map((anchor) => anchor.periodNumber),
  ]);
  return [...numbers]
    .map((periodNumber) =>
      getPeriodBoundsOf(periodNumber, anchors, segmentMap, videoEndSec),
    )
    .filter(({ startSec, endSec }) => startSec < endSec)
    .toSorted((a, b) => a.startSec - b.startSec);
};

/** Period whose recording the video shows at a moment. */
export const findPeriodAt = (
  periods: readonly PeriodBounds[],
  timeSec: number,
): PeriodBounds | undefined =>
  periods.findLast(({ shownFromSec }) => shownFromSec <= timeSec) ?? periods[0];

// ------------------------------------------------------------------ stoppages

const STOPPAGE_START: TimeAnchorType = "StoppageStart";
const STOPPAGE_END: TimeAnchorType = "StoppageEnd";

/** Part of a period in which the game clock stood still. */
export interface Stoppage {
  startSec: number;
  /** Infinite when the restart was not seen. */
  endSec: number;
  reason: StoppageReason | null;
}

const compareAnchors = (
  a: StudioDraftTimeAnchor,
  b: StudioDraftTimeAnchor,
): number =>
  a.videoTimeSec - b.videoTimeSec ||
  // At the same moment one stoppage ends before the next one starts, as in the engine.
  Number(a.type === STOPPAGE_START) - Number(b.type === STOPPAGE_START);

/**
 * Pairs the stoppage anchors of one period like the engine: a start without an end is replaced by
 * the next start, and an end without a start is ignored.
 */
const pairStoppages = (
  anchors: readonly StudioDraftTimeAnchor[],
): Stoppage[] => {
  const stoppages: Stoppage[] = [];
  let open: StudioDraftTimeAnchor | null = null;
  for (const anchor of anchors.toSorted(compareAnchors)) {
    if (anchor.type === STOPPAGE_START) {
      open = anchor;
    } else if (open) {
      stoppages.push({
        startSec: open.videoTimeSec,
        endSec: anchor.videoTimeSec,
        reason: open.stoppageReason ?? anchor.stoppageReason,
      });
      open = null;
    }
  }
  if (open) {
    stoppages.push({
      startSec: open.videoTimeSec,
      endSec: Number.POSITIVE_INFINITY,
      reason: open.stoppageReason,
    });
  }
  return stoppages;
};

/** Stoppages of every period in time order. */
export const getStoppagesByPeriod = (
  anchors: readonly StudioDraftTimeAnchor[],
): ReadonlyMap<number, readonly Stoppage[]> => {
  const groups = new Map<number, StudioDraftTimeAnchor[]>();
  for (const anchor of anchors) {
    if (anchor.type === STOPPAGE_START || anchor.type === STOPPAGE_END) {
      appendToGroup(groups, anchor.periodNumber, anchor);
    }
  }
  return new Map(
    [...groups].map(([period, group]) => [period, pairStoppages(group)]),
  );
};
