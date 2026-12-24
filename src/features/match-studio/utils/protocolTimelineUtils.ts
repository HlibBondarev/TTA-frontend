import type {
  CapColor,
  ParsedProtocolEvent,
  ProtocolCapColorMapping,
  ProtocolEventCells,
  StudioLineupPlayer,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  DISQUALIFICATION_ACTIONS,
  EVENT_DEFINITION_ID_BY_ACTION,
  TEAM_ACTIONS,
} from "./protocolConstants";

/** Port of `protocol_timeline.py`: turns the cells of a row into a timeline event. */

const SECONDS_PER_MINUTE = 60;
const CLOCK_PATTERN = /^(\d{1,2}):([0-5]\d)$/;
const RUNNING_SCORE_PATTERN =
  /^(\d{1,2})[ \t\n\r\f\v]*[-–—:][ \t\n\r\f\v]*(\d{1,2})$/;

export interface RunningScore {
  white: number;
  blue: number;
}

/** Lineup entry ids by cap number for one team. */
type LineupIndex = ReadonlyMap<number, string>;

/** Parses a countdown clock `M:SS` into seconds; `null` when it is not one. */
export const parseClock = (text: string | null): number | null => {
  const match = CLOCK_PATTERN.exec((text ?? "").trim());
  return match
    ? Number(match[1]) * SECONDS_PER_MINUTE + Number(match[2])
    : null;
};

/** Formats seconds as a countdown clock `M:SS`. */
export const formatClock = (clockSeconds: number): string => {
  const minutes = Math.floor(clockSeconds / SECONDS_PER_MINUTE);
  const seconds = String(clockSeconds % SECONDS_PER_MINUTE).padStart(2, "0");
  return `${minutes}:${seconds}`;
};

/** Parses a `White-Blue` running score; `null` when it is blank or unreadable. */
export const parseRunningScore = (text: string | null): RunningScore | null => {
  const match = RUNNING_SCORE_PATTERN.exec((text ?? "").trim());
  return match ? { white: Number(match[1]), blue: Number(match[2]) } : null;
};

/** Converts a countdown clock into the elapsed clean time of its period. */
export const cleanTimeFromClock = (
  clockSeconds: number | null,
  periodDurationSec: number,
): number | null => {
  if (clockSeconds === null || clockSeconds > periodDurationSec) return null;
  return periodDurationSec - clockSeconds;
};

/** Nominal period duration of the match in seconds. */
export const getPeriodDurationSec = (snapshot: StudioSnapshot): number =>
  snapshot.sportConfiguration.periodDurationMinutes * SECONDS_PER_MINUTE;

/** Tells whether two rows carry the same period and the same clock reading. */
export const isSameMoment = (
  first: ParsedProtocolEvent,
  second: ParsedProtocolEvent,
): boolean =>
  first.periodNumber === second.periodNumber &&
  first.clockSeconds === second.clockSeconds;

/** Side wearing the color; `null` when the color is unknown. */
export const getSideOfColor = (
  mapping: ProtocolCapColorMapping,
  color: CapColor | null,
): TeamSide | null => {
  if (color === null) return null;
  return color === mapping.homeCapColor ? "home" : "guest";
};

/** A cap number worn by two lineup entries stays unresolved. */
const indexLineup = (lineup: readonly StudioLineupPlayer[]): LineupIndex => {
  const idByNumber = new Map<number, string>();
  const ambiguousNumbers = new Set<number>();
  for (const player of lineup) {
    if (idByNumber.has(player.number)) ambiguousNumbers.add(player.number);
    idByNumber.set(player.number, player.id);
  }
  for (const number of ambiguousNumbers) idByNumber.delete(number);
  return idByNumber;
};

/** Finds lineup entries by side and cap number. */
export const createLineupLookup = (snapshot: StudioSnapshot) => {
  const indexes: Record<TeamSide, LineupIndex> = {
    home: indexLineup(snapshot.homeLineup),
    guest: indexLineup(snapshot.guestLineup),
  };
  return (side: TeamSide | null, capNumber: number | null): string | null =>
    side === null || capNumber === null
      ? null
      : (indexes[side].get(capNumber) ?? null);
};

/**
 * Derives one event per row, in sheet order and without any issue attached. The row index is the
 * position of the row.
 */
export const buildTimeline = (
  rows: readonly ProtocolEventCells[],
  mapping: ProtocolCapColorMapping,
  snapshot: StudioSnapshot,
): ParsedProtocolEvent[] => {
  const periodDurationSec = getPeriodDurationSec(snapshot);
  const findLineupId = createLineupLookup(snapshot);

  return rows.map((row, rowIndex) => {
    const isTeamEvent = TEAM_ACTIONS.has(row.actionCode);
    // A team event never belongs to a player, whatever its cap cell says.
    const capNumber = isTeamEvent ? null : row.capNumber;
    const teamSide = getSideOfColor(mapping, row.capColor);
    const clockSeconds = parseClock(row.clock);
    const score = parseRunningScore(row.runningScore);
    return {
      rowIndex,
      periodNumber: row.periodNumber,
      clock: row.clock,
      clockSeconds,
      normalizedMatchTimeSec: cleanTimeFromClock(
        clockSeconds,
        periodDurationSec,
      ),
      actionCode: row.actionCode,
      suggestedActionCode: null,
      mappedEventDefinitionId: EVENT_DEFINITION_ID_BY_ACTION[row.actionCode],
      isTeamEvent,
      isDisqualification: DISQUALIFICATION_ACTIONS.has(row.actionCode),
      capNumber,
      capColor: row.capColor,
      teamSide,
      matchLineupId: findLineupId(teamSide, capNumber),
      runningScore: row.runningScore,
      whiteScore: score?.white ?? null,
      blueScore: score?.blue ?? null,
      issueCodes: [],
      needsReview: false,
    };
  });
};
