import type {
  CapColor,
  IssueSeverity,
  ParsedProtocolEvent,
  ProtocolActionCode,
  ProtocolChecksumName,
  ProtocolFoulMark,
  ProtocolIssueCode,
  ProtocolRosterEntry,
  ProtocolValidationIssue,
  UnplacedFoulKind,
} from "../types/studioEngineTypes";
import { CAP_COLORS } from "./protocolConstants";
import {
  appendToGroup,
  createIssue,
  createRowIssue,
  findDuplicateCaps,
  formatColor,
  type ProtocolSheet,
} from "./protocolSheet";
import { isSameMoment } from "./protocolTimelineUtils";

const CHECKSUM: ProtocolChecksumName = "player_foul_counts";

type FoulClass = "X" | "П" | "DQ" | "?";
type FoulCounts = Readonly<Record<FoulClass, number>>;

const FOUL_CLASSES: readonly FoulClass[] = ["X", "П", "DQ", "?"];

const FOUL_CLASS_BY_ACTION: Readonly<
  Partial<Record<ProtocolActionCode, FoulClass>>
> = { В: "X", П: "П", ВЗ: "DQ", БЗ: "DQ", ЧК: "DQ" };

const FOUL_CLASS_BY_MARK: Readonly<Record<ProtocolFoulMark, FoulClass>> = {
  X: "X",
  П: "П",
  CIRCLED_X: "DQ",
  ВЗ: "DQ",
  БЗ: "DQ",
  ЧК: "DQ",
  UNKNOWN: "?",
};

const FOUL_KIND_BY_CLASS: Readonly<Record<FoulClass, UnplacedFoulKind>> = {
  X: "exclusion",
  П: "penalty",
  DQ: "disqualification",
  "?": "foul",
};

/** Personal fouls of one player: the timeline rows and the marks of the roster table. */
interface PlayerFouls {
  color: CapColor;
  capNumber: number;
  events: readonly ParsedProtocolEvent[];
  marks: readonly ProtocolFoulMark[];
  timeline: FoulCounts;
  roster: FoulCounts;
  /** Several roster rows share the cap, so it is unknown whose marks these are. */
  hasDuplicateRows: boolean;
}

/** Roster foul marks of one player that no timeline row accounts for. */
export interface FoulSurplus {
  color: CapColor;
  capNumber: number;
  kind: UnplacedFoulKind;
  count: number;
  comparison: string;
}

const countClasses = (classes: readonly FoulClass[]): FoulCounts => {
  const counts = { X: 0, П: 0, DQ: 0, "?": 0 };
  for (const foulClass of classes) counts[foulClass] += 1;
  return counts;
};

const describeCounts = (counts: FoulCounts): string =>
  FOUL_CLASSES.filter((foulClass) => counts[foulClass] > 0)
    .map((foulClass) => `${counts[foulClass]} ${foulClass}`)
    .join(" + ") || "none";

const describeComparison = ({ timeline, roster }: PlayerFouls): string =>
  `timeline ${describeCounts(timeline)}, roster ${describeCounts(roster)}`;

const groupFoulEvents = (
  sheet: ProtocolSheet,
  color: CapColor,
): Map<number, ParsedProtocolEvent[]> => {
  const fouls = new Map<number, ParsedProtocolEvent[]>();
  for (const event of sheet.events) {
    const isTeamFoul =
      event.actionCode in FOUL_CLASS_BY_ACTION && event.capColor === color;
    if (isTeamFoul && event.capNumber !== null) {
      appendToGroup(fouls, event.capNumber, event);
    }
  }
  return fouls;
};

const collectFoulMarks = (
  players: readonly ProtocolRosterEntry[],
): Map<number, ProtocolFoulMark[]> =>
  new Map(
    players
      .filter(({ foulMarks }) => foulMarks.length > 0)
      .map(({ capNumber, foulMarks }) => [capNumber, foulMarks]),
  );

/** Every player with a foul on the timeline or the roster, and every duplicate cap. */
const collectPlayerFouls = (
  sheet: ProtocolSheet,
  color: CapColor,
): PlayerFouls[] => {
  const { players } = sheet.rosters[color];
  const eventsByCap = groupFoulEvents(sheet, color);
  const marksByCap = collectFoulMarks(players);
  const duplicates = findDuplicateCaps(players);
  const caps = new Set([
    ...eventsByCap.keys(),
    ...marksByCap.keys(),
    ...duplicates,
  ]);
  return [...caps]
    .sort((a, b) => a - b)
    .map((capNumber) => {
      const events = eventsByCap.get(capNumber) ?? [];
      const marks = marksByCap.get(capNumber) ?? [];
      return {
        color,
        capNumber,
        events,
        marks,
        timeline: countClasses(
          events.map(({ actionCode }) => FOUL_CLASS_BY_ACTION[actionCode] ?? "?"),
        ),
        roster: countClasses(marks.map((mark) => FOUL_CLASS_BY_MARK[mark])),
        hasDuplicateRows: duplicates.has(capNumber),
      };
    });
};

/** Tells whether both tables have the same penalty fouls and every roster mark is legible. */
const hasSamePenalties = ({ timeline, roster }: PlayerFouls): boolean =>
  timeline.П === roster.П && roster["?"] === 0;

/**
 * Tells whether the marks of a disqualified player are filled up to the foul limit: secretaries
 * cross out the boxes that are still free, so two fouls may appear as `X X X`.
 */
const isPadded = (
  { events, marks }: PlayerFouls,
  maxPersonalFouls: number | null,
): boolean =>
  maxPersonalFouls !== null &&
  events.length < maxPersonalFouls &&
  marks.length === maxPersonalFouls &&
  events.some((event) => event.isDisqualification);

/**
 * Compares the disqualifications of two tables with the same number of fouls. Secretaries also
 * circle the last ordinary foul of a player who fouled out, so then a circled mark may be a plain
 * exclusion.
 */
const hasSameDisqualifications = (
  { events, marks, timeline, roster }: PlayerFouls,
  maxPersonalFouls: number | null,
): boolean => {
  const hasFouledOut =
    maxPersonalFouls !== null && events.length >= maxPersonalFouls;
  const circledCount = hasFouledOut
    ? marks.filter((mark) => mark === "CIRCLED_X").length
    : 0;
  return (
    roster.DQ - circledCount <= timeline.DQ && timeline.DQ <= roster.DQ
  );
};

const createPlayerIssue = (
  { color, capNumber, events }: PlayerFouls,
  code: ProtocolIssueCode,
  reason: string,
  severity: IssueSeverity = "error",
): ProtocolValidationIssue =>
  createIssue(code, `${formatColor(color)} #${capNumber}: ${reason}`, {
    severity,
    checksum: CHECKSUM,
    rowIndexes: events.map(({ rowIndex }) => rowIndex),
    capColor: color,
    capNumber,
  });

const checkFoulMarks = (
  fouls: PlayerFouls,
  maxPersonalFouls: number | null,
): ProtocolValidationIssue[] => {
  if (fouls.hasDuplicateRows) {
    const reason =
      "the roster has several rows with this cap, so its foul marks cannot be checked.";
    return [createPlayerIssue(fouls, "DUPLICATE_ROSTER_CAP", reason)];
  }
  const padded = isPadded(fouls, maxPersonalFouls);
  const comparison = describeComparison(fouls);
  if (fouls.events.length !== fouls.marks.length && !padded) {
    const reason = `foul count differs (${comparison}).`;
    return [createPlayerIssue(fouls, "PLAYER_FOUL_COUNT_MISMATCH", reason)];
  }
  // Padding marks stand for no foul of their own, so only the penalties can be compared.
  const hasSameTypes =
    hasSamePenalties(fouls) &&
    (padded || hasSameDisqualifications(fouls, maxPersonalFouls));
  if (hasSameTypes) return [];
  const reason = `foul types differ (${comparison}).`;
  return [
    createPlayerIssue(fouls, "PLAYER_FOUL_TYPE_MISMATCH", reason, "warning"),
  ];
};

const checkFoulLimit = (
  fouls: PlayerFouls,
  maxPersonalFouls: number | null,
): ProtocolValidationIssue[] => {
  const count = fouls.events.length;
  if (maxPersonalFouls === null || count <= maxPersonalFouls) return [];
  const reason = `${count} personal fouls exceed the maximum of ${maxPersonalFouls}.`;
  return [createPlayerIssue(fouls, "FOULS_EXCEED_MAX", reason, "warning")];
};

/**
 * Rows of a player who had already left the match for good, with a disqualification or with the
 * last allowed personal foul. Rows at the same clock belong to the same incident and are accepted.
 */
const findLateActions = (sheet: ProtocolSheet): ProtocolValidationIssue[] => {
  const issues: ProtocolValidationIssue[] = [];
  const foulCounts = new Map<string, number>();
  const dismissals = new Map<string, ParsedProtocolEvent>();
  for (const event of sheet.events) {
    if (event.capColor === null || event.capNumber === null) continue;
    const player = `${event.capColor} #${event.capNumber}`;
    const isFoul = event.actionCode in FOUL_CLASS_BY_ACTION;
    const foulCount = (foulCounts.get(player) ?? 0) + (isFoul ? 1 : 0);
    foulCounts.set(player, foulCount);
    const dismissal = dismissals.get(player);
    if (dismissal && !isSameMoment(dismissal, event)) {
      const reason =
        `${player} acts after leaving the match in period ${dismissal.periodNumber} at ` +
        `${dismissal.clock ?? "None"} (row ${dismissal.rowIndex})`;
      issues.push(
        createRowIssue(event, "ACTION_AFTER_DISQUALIFICATION", reason, {
          severity: "warning",
          checksum: CHECKSUM,
        }),
      );
    } else if (
      !dismissal &&
      (event.isDisqualification || foulCount === sheet.maxPersonalFouls)
    ) {
      dismissals.set(player, event);
    }
  }
  return issues;
};

/** Checksum 4: every player's fouls against the roster marks, and the disqualification rules. */
export const checkPlayerFoulCounts = (
  sheet: ProtocolSheet,
): ProtocolValidationIssue[] => [
  ...CAP_COLORS.flatMap((color) =>
    collectPlayerFouls(sheet, color).flatMap((fouls) => [
      ...checkFoulMarks(fouls, sheet.maxPersonalFouls),
      ...checkFoulLimit(fouls, sheet.maxPersonalFouls),
    ]),
  ),
  ...findLateActions(sheet),
];

/** Kind shared by all marks left after the timeline rows took the marks of their own class. */
const getSurplusKind = ({ timeline, roster }: PlayerFouls): UnplacedFoulKind => {
  const surplusClasses = FOUL_CLASSES.filter(
    (foulClass) => roster[foulClass] > timeline[foulClass],
  );
  return surplusClasses.length === 1
    ? FOUL_KIND_BY_CLASS[surplusClasses[0]]
    : "foul";
};

/**
 * Finds players with more foul marks on the roster than foul rows on the timeline, white caps
 * first, in cap order. Duplicate caps and the accepted padding of disqualified players are left
 * out.
 */
export const findFoulSurpluses = (sheet: ProtocolSheet): FoulSurplus[] =>
  CAP_COLORS.flatMap((color) => collectPlayerFouls(sheet, color))
    .filter(
      (fouls) =>
        fouls.marks.length > fouls.events.length &&
        !fouls.hasDuplicateRows &&
        !(isPadded(fouls, sheet.maxPersonalFouls) && hasSamePenalties(fouls)),
    )
    .map((fouls) => ({
      color: fouls.color,
      capNumber: fouls.capNumber,
      kind: getSurplusKind(fouls),
      count: fouls.marks.length - fouls.events.length,
      comparison: describeComparison(fouls),
    }));
