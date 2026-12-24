import type {
  CapColor,
  IssueSeverity,
  ParsedProtocolEvent,
  ProtocolActionCode,
  ProtocolCapColorMapping,
  ProtocolIssueCode,
  ProtocolValidationIssue,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  ACTION_GOAL,
  ACTION_PENALTY,
  ACTION_TIMEOUT,
  ACTION_UNKNOWN,
  ACTION_UNREALIZED_PENALTY,
  CAP_COLORS,
} from "./protocolConstants";
import {
  createIssue,
  createRowIssue,
  formatColor,
  getRegularEvents,
  type ProtocolSheet,
} from "./protocolSheet";
import { isSameMoment } from "./protocolTimelineUtils";

/** Port of the mapping, structural and lineup checks of `protocol_validator.py`. */

/** A yellow card may be shown to the bench, a timeout has no player, and an unknown code is an error of its own. */
const ACTIONS_WITHOUT_REQUIRED_CAP: ReadonlySet<ProtocolActionCode> = new Set([
  ACTION_TIMEOUT,
  "ЖК",
  ACTION_UNKNOWN,
]);
const PENALTY_OUTCOMES: ReadonlySet<ProtocolActionCode> = new Set([
  ACTION_GOAL,
  ACTION_UNREALIZED_PENALTY,
]);

const isUnreadable = (event: ParsedProtocolEvent): boolean =>
  event.actionCode === ACTION_UNKNOWN;

const createRowIssues = (
  events: readonly ParsedProtocolEvent[],
  code: ProtocolIssueCode,
  reason: string,
  severity: IssueSeverity = "error",
): ProtocolValidationIssue[] =>
  events.map((event) => createRowIssue(event, code, reason, { severity }));

/** Whether an unreadable row without a score directly follows a penalty of the other team. */
const isProbableMissedPenalty = (
  event: ParsedProtocolEvent,
  previous: ParsedProtocolEvent | undefined,
): boolean => {
  if (previous?.actionCode !== ACTION_PENALTY) return false;
  if (!isUnreadable(event) || (event.runningScore ?? "").trim()) return false;
  const areOpponents =
    previous.capColor !== null &&
    event.capColor !== null &&
    previous.capColor !== event.capColor;
  return (
    areOpponents && event.clockSeconds !== null && isSameMoment(previous, event)
  );
};

/** Suggests `НР` for unreadable codes; the code itself, its error and the review flag stay. */
export const suggestActionCodes = (
  events: readonly ParsedProtocolEvent[],
): ParsedProtocolEvent[] =>
  events.map((event, index) =>
    isProbableMissedPenalty(event, events[index - 1])
      ? { ...event, suggestedActionCode: ACTION_UNREALIZED_PENALTY }
      : event,
  );

/** Warns about an assumed mapping on every row whose team was derived from it. */
export const checkCapColorMapping = (
  mapping: ProtocolCapColorMapping,
  events: readonly ParsedProtocolEvent[],
): ProtocolValidationIssue[] => {
  if (mapping.source !== "default_home_white") return [];
  return [
    createIssue(
      "CAP_COLOR_MAPPING_UNCERTAIN",
      "Neither the team names nor the rosters identify the teams; assumed that the home team " +
        "wears white caps. Pass homeCapColorHint to confirm.",
      {
        severity: "warning",
        rowIndexes: events
          .filter(({ capColor }) => capColor !== null)
          .map(({ rowIndex }) => rowIndex),
      },
    ),
  ];
};

/** Whether two rows belong to different teams; an unreadable color gets the benefit. */
const mayBeOpponents = (
  first: ParsedProtocolEvent,
  second: ParsedProtocolEvent,
): boolean =>
  first.capColor === null ||
  second.capColor === null ||
  first.capColor !== second.capColor;

/** First unused outcome of a penalty among the rows of the same moment that follow it. */
const findPenaltyOutcome = (
  penalty: ParsedProtocolEvent,
  followers: readonly ParsedProtocolEvent[],
  usedRows: ReadonlySet<number>,
): ParsedProtocolEvent | undefined => {
  const firstLater = followers.findIndex(
    (event) => !isSameMoment(penalty, event),
  );
  const sameMoment =
    firstLater === -1 ? followers : followers.slice(0, firstLater);
  return sameMoment.find(
    (event) =>
      PENALTY_OUTCOMES.has(event.actionCode) &&
      !usedRows.has(event.rowIndex) &&
      mayBeOpponents(penalty, event),
  );
};

/** Every penalty needs a goal or a miss of the other team at the same clock, and vice versa. */
const checkPenalties = (
  events: readonly ParsedProtocolEvent[],
): ProtocolValidationIssue[] => {
  const outcomeRows = new Set<number>();
  const unresolved: ParsedProtocolEvent[] = [];
  for (const [position, event] of events.entries()) {
    if (event.actionCode !== ACTION_PENALTY) continue;
    const followers = events.slice(position + 1);
    const outcome = findPenaltyOutcome(event, followers, outcomeRows);
    if (outcome) {
      outcomeRows.add(outcome.rowIndex);
    } else {
      unresolved.push(event);
    }
  }
  const orphans = events.filter(
    ({ actionCode, rowIndex }) =>
      actionCode === ACTION_UNREALIZED_PENALTY && !outcomeRows.has(rowIndex),
  );
  return [
    ...createRowIssues(
      unresolved,
      "PENALTY_WITHOUT_OUTCOME",
      "the penalty has no Г or НР row of the other team at the same clock",
      "warning",
    ),
    ...createRowIssues(
      orphans,
      "ORPHAN_UNREALIZED_PENALTY",
      "НР does not follow a П row of the other team at the same clock",
      "warning",
    ),
  ];
};

const describePeriods = (periods: readonly number[]): string =>
  periods.join(", ") || "none";

/** Compares the timeout rows of a team with the marked boxes of the result table. */
const checkTimeouts = (
  sheet: ProtocolSheet,
  color: CapColor,
): ProtocolValidationIssue[] => {
  const rows = sheet.events.filter(
    (event) =>
      event.actionCode === ACTION_TIMEOUT && event.capColor === color,
  );
  const called = describePeriods(
    rows.map(({ periodNumber }) => periodNumber).sort((a, b) => a - b),
  );
  const marked = describePeriods(
    sheet.scoreSummary[color].timeoutPeriods.toSorted((a, b) => a - b),
  );
  if (called === marked) return [];
  return [
    createIssue(
      "TIMEOUT_COUNT_MISMATCH",
      `${formatColor(color)} timeouts differ: periods ${called} on the timeline, ${marked} in ` +
        "the timeout boxes.",
      {
        severity: "warning",
        rowIndexes: rows.map(({ rowIndex }) => rowIndex),
        capColor: color,
      },
    ),
  ];
};

/** Checks that every row can be used and that penalties and timeouts are consistent. */
export const checkStructure = (
  sheet: ProtocolSheet,
): ProtocolValidationIssue[] => {
  const { events } = sheet;
  if (events.length === 0) {
    return [
      createIssue(
        "NO_PROTOCOL_EVENTS",
        "No chronological protocol row was found on the image.",
      ),
    ];
  }
  const readableEvents = events.filter((event) => !isUnreadable(event));
  return [
    ...createRowIssues(
      events.filter((event) => isUnreadable(event)),
      "UNKNOWN_ACTION_CODE",
      "the action code is blank or unreadable",
    ),
    ...createRowIssues(
      readableEvents.filter(({ capColor }) => capColor === null),
      "CAP_COLOR_MISSING",
      "the cap color is blank or unreadable, so the team is unknown",
    ),
    ...createRowIssues(
      events.filter(
        ({ actionCode, capNumber }) =>
          capNumber === null && !ACTIONS_WITHOUT_REQUIRED_CAP.has(actionCode),
      ),
      "CAP_NUMBER_MISSING",
      "the cap number is blank or unreadable",
    ),
    // A shootout attempt is no penalty foul: its miss has no penalty row before it.
    ...checkPenalties(getRegularEvents(sheet)),
    ...CAP_COLORS.flatMap((color) => checkTimeouts(sheet, color)),
  ];
};

const checkTeamLineup = (
  events: readonly ParsedProtocolEvent[],
  side: TeamSide,
  hasLineup: boolean,
): ProtocolValidationIssue[] => {
  const unmatched = events.filter(
    (event) =>
      event.teamSide === side &&
      event.capNumber !== null &&
      event.matchLineupId === null,
  );
  if (hasLineup) {
    return createRowIssues(
      unmatched,
      "CAP_NOT_IN_LINEUP",
      `the cap does not match exactly one entry of the ${side} lineup`,
    );
  }
  if (unmatched.length === 0) return [];
  return [
    createIssue(
      "CAP_NOT_IN_LINEUP",
      `The snapshot has no ${side} lineup; ${unmatched.length} ${side} row(s) have no lineup ` +
        "entry.",
      {
        severity: "warning",
        rowIndexes: unmatched.map(({ rowIndex }) => rowIndex),
        capColor: unmatched[0].capColor,
      },
    ),
  ];
};

/**
 * Reports caps without a lineup entry. With an empty lineup (single-team mode) the whole team
 * shares one warning; with a lineup every unmatched row is an error of its own.
 */
export const checkLineups = (
  events: readonly ParsedProtocolEvent[],
  snapshot: StudioSnapshot,
): ProtocolValidationIssue[] => [
  ...checkTeamLineup(events, "home", snapshot.homeLineup.length > 0),
  ...checkTeamLineup(events, "guest", snapshot.guestLineup.length > 0),
];
