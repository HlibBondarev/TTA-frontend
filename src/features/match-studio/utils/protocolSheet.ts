import type {
  CapColor,
  ParsedProtocolEvent,
  ProtocolIssueCode,
  ProtocolRosterEntry,
  ProtocolRosterSummaries,
  ProtocolScoreSummary,
  ProtocolValidationIssue,
} from "../types/studioEngineTypes";
import { ACTION_GOAL, CAP_COLORS } from "./protocolConstants";

/** Everything the checksums compare: the timeline and the tables around it. */
export interface ProtocolSheet {
  events: readonly ParsedProtocolEvent[];
  rosters: ProtocolRosterSummaries;
  scoreSummary: ProtocolScoreSummary;
  periodsCount: number;
  periodDurationSec: number;
  maxPersonalFouls: number | null;
}

type IssueDetails = Omit<ProtocolValidationIssue, "code" | "message">;

const DEFAULT_ISSUE_DETAILS: IssueDetails = {
  severity: "error",
  checksum: null,
  rowIndexes: [],
  periodNumber: null,
  capColor: null,
  capNumber: null,
};

/** Creates an issue; omitted details mean an error that belongs to no checksum, row or player. */
export const createIssue = (
  code: ProtocolIssueCode,
  message: string,
  details: Partial<IssueDetails> = {},
): ProtocolValidationIssue => ({
  code,
  message,
  ...DEFAULT_ISSUE_DETAILS,
  ...details,
});

/** Creates an issue about a single row, located by its period, cap color and cap number. */
export const createRowIssue = (
  event: ParsedProtocolEvent,
  code: ProtocolIssueCode,
  reason: string,
  details: Partial<IssueDetails> = {},
): ProtocolValidationIssue =>
  createIssue(code, `Row ${event.rowIndex}: ${reason}.`, {
    rowIndexes: [event.rowIndex],
    periodNumber: event.periodNumber,
    capColor: event.capColor,
    capNumber: event.capNumber,
    ...details,
  });

export const formatColor = (color: CapColor): string =>
  color === "white" ? "White" : "Blue";

/** Regular period numbers of the match. */
export const getRegularPeriods = (sheet: ProtocolSheet): number[] =>
  Array.from({ length: sheet.periodsCount }, (_, index) => index + 1);

/** Period number given to penalty shootout rows. */
export const getShootoutPeriod = (sheet: ProtocolSheet): number =>
  sheet.periodsCount + 1;

/** Tells whether the result table records shootout goals. */
export const hasShootout = (sheet: ProtocolSheet): boolean =>
  CAP_COLORS.some((color) => Boolean(sheet.scoreSummary[color].shootoutGoals));

/** Rows of the regular periods. */
export const getRegularEvents = (sheet: ProtocolSheet): ParsedProtocolEvent[] =>
  sheet.events.filter(
    ({ periodNumber }) =>
      periodNumber >= 1 && periodNumber <= sheet.periodsCount,
  );

export const isGoalOf = (
  event: ParsedProtocolEvent,
  color: CapColor,
): boolean => event.actionCode === ACTION_GOAL && event.capColor === color;

/** Cap numbers written on more than one roster row; it is unknown which row is right. */
export const findDuplicateCaps = (
  players: readonly ProtocolRosterEntry[],
): Set<number> => {
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  for (const { capNumber } of players) {
    if (seen.has(capNumber)) duplicates.add(capNumber);
    seen.add(capNumber);
  }
  return duplicates;
};

/** Appends a value to the list stored under a key. */
export const appendToGroup = <K, V>(
  groups: Map<K, V[]>,
  key: K,
  value: V,
): void => {
  const group = groups.get(key);
  if (group) {
    group.push(value);
  } else {
    groups.set(key, [value]);
  }
};

/** Quotes the text of a cell in the same way as the messages of the engine. */
export const quoteCell = (text: string | null): string =>
  text === null ? "None" : `'${text}'`;
