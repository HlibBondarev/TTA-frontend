import type {
  ParsedProtocolEvent,
  ProtocolChecksumName,
  ProtocolIssueCode,
  ProtocolValidationIssue,
} from "../types/studioEngineTypes";
import {
  createRowIssue,
  getRegularPeriods,
  getShootoutPeriod,
  hasShootout,
  quoteCell,
  type ProtocolSheet,
} from "./protocolSheet";
import { formatClock } from "./protocolTimelineUtils";

const CHECKSUM: ProtocolChecksumName = "clock_monotonic";

const createClockIssue = (
  event: ParsedProtocolEvent,
  code: ProtocolIssueCode,
  reason: string,
): ProtocolValidationIssue =>
  createRowIssue(event, code, reason, { checksum: CHECKSUM });

const isPeriodOfMatch = (periodNumber: number, lastPeriod: number): boolean =>
  Number.isInteger(periodNumber) &&
  periodNumber >= 1 &&
  periodNumber <= lastPeriod;

const describePeriodProblem = (
  event: ParsedProtocolEvent,
  previous: ParsedProtocolEvent | undefined,
  lastPeriod: number,
): string | null => {
  const { periodNumber } = event;
  if (!isPeriodOfMatch(periodNumber, lastPeriod)) {
    return `period ${periodNumber} is not a period of this match`;
  }
  return previous && periodNumber < previous.periodNumber
    ? `period ${periodNumber} follows period ${previous.periodNumber}`
    : null;
};

/** Rows whose period does not exist, or that go back to an earlier period. */
const findPeriodIssues = (sheet: ProtocolSheet): ProtocolValidationIssue[] => {
  const lastPeriod = hasShootout(sheet)
    ? getShootoutPeriod(sheet)
    : sheet.periodsCount;
  return sheet.events.flatMap((event, index) => {
    const reason = describePeriodProblem(
      event,
      sheet.events[index - 1],
      lastPeriod,
    );
    return reason
      ? [createClockIssue(event, "PERIOD_SEQUENCE_INVALID", reason)]
      : [];
  });
};

const checkClockValue = (
  event: ParsedProtocolEvent,
  periodDurationSec: number,
): ProtocolValidationIssue[] => {
  if (event.clockSeconds === null) {
    const reason = `clock ${quoteCell(event.clock)} is not a readable M:SS time`;
    return [createClockIssue(event, "CLOCK_PARSE_ERROR", reason)];
  }
  if (event.normalizedMatchTimeSec === null) {
    const reason = `clock ${event.clock} is outside 0:00-${formatClock(periodDurationSec)}`;
    return [createClockIssue(event, "CLOCK_OUT_OF_RANGE", reason)];
  }
  return [];
};

/** For every position, the length of the longest non-increasing subsequence starting there. */
const measureCountdowns = (values: readonly number[]): number[] => {
  const lengths = values.map(() => 1);
  for (let position = values.length - 1; position >= 0; position -= 1) {
    for (let later = position + 1; later < values.length; later += 1) {
      if (values[later] <= values[position]) {
        lengths[position] = Math.max(lengths[position], lengths[later] + 1);
      }
    }
  }
  return lengths;
};

/**
 * Positions of the longest non-increasing subsequence. Among several longest ones the one that
 * keeps the earliest positions wins, so in `6:43 -> 6:55` the later value is left out.
 */
const findLongestCountdown = (values: readonly number[]): Set<number> => {
  const lengths = measureCountdowns(values);
  const kept = new Set<number>();
  let remaining = Math.max(0, ...lengths);
  let ceiling = Infinity;
  for (const [position, value] of values.entries()) {
    if (lengths[position] === remaining && value <= ceiling) {
      kept.add(position);
      remaining -= 1;
      ceiling = value;
    }
  }
  return kept;
};

const describeNeighbour = (clock: number | undefined): string =>
  clock === undefined ? "none" : formatClock(clock);

/** Flags the smallest set of rows that must be wrong for the other clocks to count down. */
const findOrderIssues = (
  rows: readonly ParsedProtocolEvent[],
): ProtocolValidationIssue[] => {
  const readable = rows.filter((event) => event.normalizedMatchTimeSec !== null);
  const clocks = readable.map((event) => event.clockSeconds ?? 0);
  const kept = findLongestCountdown(clocks);
  return readable.flatMap((event, position) => {
    if (kept.has(position)) return [];
    const previous = describeNeighbour(clocks[position - 1]);
    const next = describeNeighbour(clocks[position + 1]);
    const reason =
      `clock ${event.clock} breaks the countdown of period ${event.periodNumber} ` +
      `(previous ${previous}, next ${next})`;
    return [createClockIssue(event, "CLOCK_NON_MONOTONIC", reason)];
  });
};

/** Checksum 1: clocks parse, stay in range and never increase within a period. */
export const checkClockMonotonic = (
  sheet: ProtocolSheet,
): ProtocolValidationIssue[] => [
  ...findPeriodIssues(sheet),
  ...getRegularPeriods(sheet).flatMap((period) => {
    const rows = sheet.events.filter((event) => event.periodNumber === period);
    return [
      ...rows.flatMap((event) => checkClockValue(event, sheet.periodDurationSec)),
      ...findOrderIssues(rows),
    ];
  }),
];
