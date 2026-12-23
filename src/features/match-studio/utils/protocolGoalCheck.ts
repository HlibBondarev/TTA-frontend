import type {
  CapColor,
  ProtocolChecksumName,
  ProtocolValidationIssue,
} from "../types/studioEngineTypes";
import { CAP_COLORS } from "./protocolConstants";
import {
  appendToGroup,
  createIssue,
  findDuplicateCaps,
  formatColor,
  getRegularEvents,
  isGoalOf,
  type ProtocolSheet,
} from "./protocolSheet";

const CHECKSUM: ProtocolChecksumName = "player_goal_tallies";

/** Goals and tally marks of one player in one period. */
interface GoalCell {
  capNumber: number;
  periodNumber: number;
  rowIndexes: number[];
  /** `null` marks an illegible cell; a player or a cell missing on the roster has no marks. */
  tally: number | null;
}

const getCellKey = (capNumber: number, periodNumber: number): string =>
  `${capNumber}/${periodNumber}`;

/** Row indexes of a team's goals by player and period. */
const groupGoalRows = (
  sheet: ProtocolSheet,
  color: CapColor,
): Map<string, GoalCell> => {
  const cells = new Map<string, GoalCell>();
  for (const event of getRegularEvents(sheet)) {
    const { capNumber, periodNumber, rowIndex } = event;
    if (!isGoalOf(event, color) || capNumber === null) continue;
    const key = getCellKey(capNumber, periodNumber);
    const cell = cells.get(key);
    if (cell) {
      cell.rowIndexes.push(rowIndex);
    } else {
      cells.set(key, { capNumber, periodNumber, rowIndexes: [rowIndex], tally: 0 });
    }
  }
  return cells;
};

const addTallies = (
  cells: Map<string, GoalCell>,
  sheet: ProtocolSheet,
  color: CapColor,
): void => {
  for (const { capNumber, goalsByPeriod } of sheet.rosters[color].players) {
    for (const [index, tally] of goalsByPeriod
      .slice(0, sheet.periodsCount)
      .entries()) {
      const periodNumber = index + 1;
      const key = getCellKey(capNumber, periodNumber);
      const rowIndexes = cells.get(key)?.rowIndexes ?? [];
      cells.set(key, { capNumber, periodNumber, rowIndexes, tally });
    }
  }
};

const createDuplicateIssue = (
  color: CapColor,
  capNumber: number,
  rowIndexes: number[],
): ProtocolValidationIssue =>
  createIssue(
    "DUPLICATE_ROSTER_CAP",
    `${formatColor(color)} #${capNumber}: the roster has several rows with this cap, so its goal ` +
      "tallies cannot be checked.",
    { checksum: CHECKSUM, rowIndexes, capColor: color, capNumber },
  );

const createTallyIssue = (
  color: CapColor,
  { capNumber, periodNumber, rowIndexes, tally }: GoalCell,
): ProtocolValidationIssue => {
  const written = tally === null ? "is unreadable" : `has ${tally} mark(s)`;
  return createIssue(
    "PLAYER_GOAL_TALLY_MISMATCH",
    `${formatColor(color)} #${capNumber}, period ${periodNumber}: the timeline has ` +
      `${rowIndexes.length} goal(s), the roster tally ${written}.`,
    {
      severity: tally === null ? "warning" : "error",
      checksum: CHECKSUM,
      rowIndexes,
      periodNumber,
      capColor: color,
      capNumber,
    },
  );
};

const checkTeam = (
  sheet: ProtocolSheet,
  color: CapColor,
): ProtocolValidationIssue[] => {
  const cells = groupGoalRows(sheet, color);
  const rowsByCap = new Map<number, number[]>();
  for (const { capNumber, rowIndexes } of cells.values()) {
    for (const rowIndex of rowIndexes) {
      appendToGroup(rowsByCap, capNumber, rowIndex);
    }
  }
  addTallies(cells, sheet, color);

  const duplicates = findDuplicateCaps(sheet.rosters[color].players);
  const mismatches = [...cells.values()]
    .filter(
      ({ capNumber, rowIndexes, tally }) =>
        !duplicates.has(capNumber) && tally !== rowIndexes.length,
    )
    .sort(
      (a, b) => a.capNumber - b.capNumber || a.periodNumber - b.periodNumber,
    );
  return [
    ...[...duplicates]
      .sort((a, b) => a - b)
      .map((cap) => createDuplicateIssue(color, cap, rowsByCap.get(cap) ?? [])),
    ...mismatches.map((cell) => createTallyIssue(color, cell)),
  ];
};

/**
 * Checksum 3: every player's goals per period against the tally marks of the roster table. A cap
 * with several roster rows is reported instead of being compared with one of them.
 */
export const checkPlayerGoalTallies = (
  sheet: ProtocolSheet,
): ProtocolValidationIssue[] =>
  CAP_COLORS.flatMap((color) => checkTeam(sheet, color));
