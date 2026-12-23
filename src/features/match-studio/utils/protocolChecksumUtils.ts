import type {
  IssueSeverity,
  ParsedProtocolEvent,
  ProtocolCapColorMapping,
  ProtocolChecksumName,
  ProtocolChecksumResult,
  ProtocolEventCells,
  ProtocolIssueCode,
  ProtocolParseResponse,
  ProtocolUnplacedRosterHint,
  ProtocolValidationIssue,
  ProtocolValidationReport,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import { checkClockMonotonic } from "./protocolClockCheck";
import { PROTOCOL_CHECKSUMS } from "./protocolConstants";
import { checkPlayerFoulCounts, findFoulSurpluses } from "./protocolFoulCheck";
import { checkPlayerGoalTallies } from "./protocolGoalCheck";
import { checkRunningScoreContinuity } from "./protocolScoreCheck";
import { appendToGroup, formatColor, type ProtocolSheet } from "./protocolSheet";
import {
  checkCapColorMapping,
  checkLineups,
  checkStructure,
  suggestActionCodes,
} from "./protocolStructureCheck";
import {
  buildTimeline,
  createLineupLookup,
  getPeriodDurationSec,
  getSideOfColor,
} from "./protocolTimelineUtils";

/**
 * Deterministic re-validation of an edited paper protocol. It is a port of `protocol_validator.py`
 * and `protocol_checksums.py` of the engine: rules, severities, messages and order are the same,
 * so an edit gives the same report as the engine without another Gemini call.
 */

const FIRST_CAP_NUMBER = 1;

const countIssues = (
  issues: readonly ProtocolValidationIssue[],
  severity: IssueSeverity,
): number => issues.filter((issue) => issue.severity === severity).length;

/** A checksum passes when it raised no error. */
const summarizeChecksum = (
  name: ProtocolChecksumName,
  issues: readonly ProtocolValidationIssue[],
): ProtocolChecksumResult => {
  const ownIssues = issues.filter(({ checksum }) => checksum === name);
  const errorCount = countIssues(ownIssues, "error");
  return {
    name,
    passed: errorCount === 0,
    errorCount,
    warningCount: countIssues(ownIssues, "warning"),
  };
};

const createReport = (
  issues: ProtocolValidationIssue[],
): ProtocolValidationReport => {
  const errorCount = countIssues(issues, "error");
  return {
    isValid: errorCount === 0,
    errorCount,
    warningCount: countIssues(issues, "warning"),
    checksums: PROTOCOL_CHECKSUMS.map(({ name }) =>
      summarizeChecksum(name, issues),
    ),
    issues,
  };
};

/** Attaches the distinct issue codes of every row; a row with any issue needs review. */
const annotateEvents = (
  events: readonly ParsedProtocolEvent[],
  issues: readonly ProtocolValidationIssue[],
): ParsedProtocolEvent[] => {
  const codesByRow = new Map<number, ProtocolIssueCode[]>();
  for (const { code, rowIndexes } of issues) {
    for (const rowIndex of rowIndexes) {
      appendToGroup(codesByRow, rowIndex, code);
    }
  }
  return events.map((event) => {
    const issueCodes = [...new Set(codesByRow.get(event.rowIndex))];
    return { ...event, issueCodes, needsReview: issueCodes.length > 0 };
  });
};

/** Hints for roster fouls without a timeline row; a misread cap below 1 names no player. */
const createRosterHints = (
  sheet: ProtocolSheet,
  mapping: ProtocolCapColorMapping,
  snapshot: StudioSnapshot,
): ProtocolUnplacedRosterHint[] => {
  const findLineupId = createLineupLookup(snapshot);
  return findFoulSurpluses(sheet)
    .filter(({ capNumber }) => capNumber >= FIRST_CAP_NUMBER)
    .map(({ color, capNumber, kind, count, comparison }) => {
      const teamSide = getSideOfColor(mapping, color) ?? "guest";
      return {
        teamSide,
        capColor: color,
        capNumber,
        matchLineupId: findLineupId(teamSide, capNumber),
        kind,
        count,
        reason:
          `${formatColor(color)} #${capNumber}: ${count} foul mark(s) of the roster have no ` +
          `timeline row (${comparison}).`,
      };
    });
};

/**
 * Rebuilds a protocol after a change of its rows or of the cap colors: the derived fields of every
 * row, the four checksums, the structural checks and the roster hints.
 *
 * @param protocol - Protocol whose header, rosters, result table and usage stay as they are.
 * @param rows - Cells of the chronological table in sheet order.
 * @param snapshot - Match data with both lineups and the period settings.
 */
export const revalidateProtocol = (
  protocol: ProtocolParseResponse,
  rows: readonly ProtocolEventCells[],
  snapshot: StudioSnapshot,
): ProtocolParseResponse => {
  const { capColorMapping, rosters, scoreSummary } = protocol;
  const events = suggestActionCodes(
    buildTimeline(rows, capColorMapping, snapshot),
  );
  const sheet: ProtocolSheet = {
    events,
    rosters,
    scoreSummary,
    periodsCount: snapshot.sportConfiguration.periodsCount,
    periodDurationSec: getPeriodDurationSec(snapshot),
    maxPersonalFouls: snapshot.sportConfiguration.maxPersonalFouls,
  };
  const issues = [
    ...checkCapColorMapping(capColorMapping, events),
    ...checkStructure(sheet),
    ...checkLineups(events, snapshot),
    ...checkClockMonotonic(sheet),
    ...checkRunningScoreContinuity(sheet),
    ...checkPlayerGoalTallies(sheet),
    ...checkPlayerFoulCounts(sheet),
  ];
  return {
    ...protocol,
    events: annotateEvents(events, issues),
    validation: createReport(issues),
    unplacedRosterHints: createRosterHints(sheet, capColorMapping, snapshot),
  };
};

const applyCapColors = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
  colors: Pick<ProtocolCapColorMapping, "homeCapColor" | "guestCapColor">,
): ProtocolParseResponse => {
  // The user's word counts as much as the hint of a scan request.
  const capColorMapping: ProtocolCapColorMapping = {
    ...colors,
    source: "hint",
    confidence: 1,
  };
  return revalidateProtocol(
    { ...protocol, capColorMapping },
    protocol.events,
    snapshot,
  );
};

/** Gives the white rows of the sheet to the other team, and the blue ones too. */
export const swapCapColors = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
): ProtocolParseResponse => {
  const { homeCapColor, guestCapColor } = protocol.capColorMapping;
  return applyCapColors(protocol, snapshot, {
    homeCapColor: guestCapColor,
    guestCapColor: homeCapColor,
  });
};

/** Keeps the cap colors that the engine had to assume and drops the warning about them. */
export const confirmCapColors = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
): ProtocolParseResponse => {
  const { homeCapColor, guestCapColor } = protocol.capColorMapping;
  return applyCapColors(protocol, snapshot, { homeCapColor, guestCapColor });
};
