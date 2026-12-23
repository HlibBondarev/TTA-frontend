import type {
  CapColor,
  IssueSeverity,
  ParsedProtocolEvent,
  ProtocolChecksumName,
  ProtocolIssueCode,
  ProtocolValidationIssue,
} from "../types/studioEngineTypes";
import { ACTION_GOAL, CAP_COLORS } from "./protocolConstants";
import {
  createIssue,
  createRowIssue,
  getRegularEvents,
  getRegularPeriods,
  getShootoutPeriod,
  isGoalOf,
  quoteCell,
  type ProtocolSheet,
} from "./protocolSheet";
import type { RunningScore } from "./protocolTimelineUtils";

const CHECKSUM: ProtocolChecksumName = "running_score_continuity";
const NO_GOAL: RunningScore = { white: 0, blue: 0 };
const GOAL_BY_COLOR: Readonly<Record<CapColor, RunningScore>> = {
  white: { white: 1, blue: 0 },
  blue: { white: 0, blue: 1 },
};

type GoalCounter = (period: number) => number;

const formatScore = ({ white, blue }: RunningScore): string =>
  `${white}-${blue}`;

const includesScore = (
  scores: readonly RunningScore[],
  score: RunningScore,
): boolean =>
  scores.some(({ white, blue }) => white === score.white && blue === score.blue);

/** A goal of unknown color may belong to either team. */
const getScoreIncrements = (event: ParsedProtocolEvent): RunningScore[] => {
  if (event.actionCode !== ACTION_GOAL) return [NO_GOAL];
  return event.capColor === null
    ? CAP_COLORS.map((color) => GOAL_BY_COLOR[color])
    : [GOAL_BY_COLOR[event.capColor]];
};

/** Distinct scores that may follow the event. */
const getNextScores = (
  event: ParsedProtocolEvent,
  bases: readonly RunningScore[],
): RunningScore[] => {
  const increments = getScoreIncrements(event);
  const scores = bases.flatMap((base) =>
    increments.map((goal) => ({
      white: base.white + goal.white,
      blue: base.blue + goal.blue,
    })),
  );
  return [
    ...new Map(scores.map((score) => [formatScore(score), score])).values(),
  ];
};

const getWrittenScore = (event: ParsedProtocolEvent): RunningScore | null =>
  event.whiteScore === null || event.blueScore === null
    ? null
    : { white: event.whiteScore, blue: event.blueScore };

/** A goal needs a score; on any other row only an unreadable (not a blank) one is reported. */
const checkMissingScore = (
  event: ParsedProtocolEvent,
): ProtocolValidationIssue[] => {
  const isGoal = event.actionCode === ACTION_GOAL;
  const text = (event.runningScore ?? "").trim();
  if (!isGoal && !text) return [];
  const reason = text
    ? `running score ${quoteCell(text)} is unreadable`
    : "goal without a running score";
  return [
    createRowIssue(event, "MISSING_RUNNING_SCORE", reason, {
      checksum: CHECKSUM,
      severity: isGoal ? "error" : "warning",
    }),
  ];
};

/**
 * Follows the score from `0-0`. After a mismatch the next row may continue either from the counted
 * or from the written score, so one misread score or one missing goal is reported only once.
 */
const findRunningScoreIssues = (
  events: readonly ParsedProtocolEvent[],
): ProtocolValidationIssue[] => {
  const issues: ProtocolValidationIssue[] = [];
  let bases: RunningScore[] = [NO_GOAL];
  for (const event of events) {
    const candidates = getNextScores(event, bases);
    const written = getWrittenScore(event);
    if (written === null) {
      issues.push(...checkMissingScore(event));
      bases = candidates;
    } else if (includesScore(candidates, written)) {
      bases = [written];
    } else {
      const expected = candidates.map((score) => formatScore(score));
      const reason =
        `running score ${formatScore(written)} does not continue the timeline ` +
        `(expected ${expected.join(" or ")})`;
      issues.push(
        createRowIssue(event, "RUNNING_SCORE_MISMATCH", reason, {
          checksum: CHECKSUM,
        }),
      );
      bases = [...candidates, written];
    }
  }
  return issues;
};

const createGoalCounter = (
  sheet: ProtocolSheet,
  color: CapColor,
): GoalCounter => {
  const counts = new Map<number, number>();
  for (const event of sheet.events) {
    if (isGoalOf(event, color)) {
      counts.set(event.periodNumber, (counts.get(event.periodNumber) ?? 0) + 1);
    }
  }
  return (period) => counts.get(period) ?? 0;
};

/** Creates an issue about a cell of the result or roster total tables; no row is at fault. */
const createSummaryIssue = (
  code: ProtocolIssueCode,
  color: CapColor,
  message: string,
  severity: IssueSeverity = "error",
  periodNumber: number | null = null,
): ProtocolValidationIssue =>
  createIssue(code, message, {
    severity,
    checksum: CHECKSUM,
    periodNumber,
    capColor: color,
  });

const checkPeriodScores = (
  sheet: ProtocolSheet,
  color: CapColor,
  countGoals: GoalCounter,
): ProtocolValidationIssue[] => {
  const { goalsByPeriod, shootoutGoals } = sheet.scoreSummary[color];
  const cells = getRegularPeriods(sheet).map((period) => ({
    period,
    written: goalsByPeriod[period - 1] ?? null,
  }));
  // Without shootout rows the table is the only record of the shootout. With them both teams are
  // compared, because a team without a goal row may be the one with the missing goal.
  const shootoutPeriod = getShootoutPeriod(sheet);
  if (sheet.events.some((event) => event.periodNumber === shootoutPeriod)) {
    cells.push({ period: shootoutPeriod, written: shootoutGoals ?? 0 });
  }
  return cells
    .filter(
      ({ period, written }) => written !== null && written !== countGoals(period),
    )
    .map(({ period, written }) =>
      createSummaryIssue(
        "PERIOD_SCORE_MISMATCH",
        color,
        `Period ${period}: the timeline has ${countGoals(period)} ${color} goal(s), the result ` +
          `table says ${written}.`,
        "error",
        period,
      ),
    );
};

/** Compares the total; secretaries write it with or without the shootout goals. */
const checkFinalScore = (
  sheet: ProtocolSheet,
  color: CapColor,
  countGoals: GoalCounter,
): ProtocolValidationIssue[] => {
  const { shootoutGoals, totalGoals } = sheet.scoreSummary[color];
  const regularGoals = getRegularPeriods(sheet).reduce(
    (total, period) => total + countGoals(period),
    0,
  );
  const allGoals = regularGoals + (shootoutGoals ?? 0);
  if (totalGoals === null || [regularGoals, allGoals].includes(totalGoals)) {
    return [];
  }
  return [
    createSummaryIssue(
      "FINAL_SCORE_MISMATCH",
      color,
      `The timeline has ${Math.max(regularGoals, allGoals)} ${color} goal(s) in total, the ` +
        `result table says ${totalGoals}.`,
    ),
  ];
};

/** Says so when the result table cannot confirm the timeline, instead of passing silently. */
const checkSummaryCompleteness = (
  sheet: ProtocolSheet,
  color: CapColor,
): ProtocolValidationIssue[] => {
  const { goalsByPeriod, totalGoals } = sheet.scoreSummary[color];
  const missing = getRegularPeriods(sheet)
    .filter((period) => (goalsByPeriod[period - 1] ?? null) === null)
    .map((period) => `period ${period}`);
  if (totalGoals === null) missing.push("total");
  if (missing.length === 0) return [];
  return [
    createSummaryIssue(
      "SCORE_SUMMARY_INCOMPLETE",
      color,
      `The result table has no readable ${color} goals for: ${missing.join(", ")}.`,
      "warning",
    ),
  ];
};

const checkRosterTotals = (
  sheet: ProtocolSheet,
  color: CapColor,
  countGoals: GoalCounter,
): ProtocolValidationIssue[] => {
  const totals = sheet.rosters[color].totalGoalsByPeriod;
  return getRegularPeriods(sheet).flatMap((period) => {
    const written = totals[period - 1] ?? null;
    if (written === null || written === countGoals(period)) return [];
    return [
      createSummaryIssue(
        "ROSTER_TOTAL_MISMATCH",
        color,
        `Period ${period}: the timeline has ${countGoals(period)} ${color} goal(s), the roster ` +
          `total says ${written}.`,
        "warning",
        period,
      ),
    ];
  });
};

/** Checksum 2: the running score row by row, and against the result and roster total tables. */
export const checkRunningScoreContinuity = (
  sheet: ProtocolSheet,
): ProtocolValidationIssue[] => [
  ...findRunningScoreIssues(getRegularEvents(sheet)),
  ...CAP_COLORS.flatMap((color) => {
    const countGoals = createGoalCounter(sheet, color);
    return [
      ...checkPeriodScores(sheet, color, countGoals),
      ...checkFinalScore(sheet, color, countGoals),
      ...checkSummaryCompleteness(sheet, color),
      ...checkRosterTotals(sheet, color, countGoals),
    ];
  }),
];
