import type {
  EventDefinitionLookup,
  GameEvent,
  MatchLineupLookup,
  PlayerRosterLookup,
} from "../../../db/ttaDatabase";
import { isScoringEvent } from "../../../utils/scoreUtils";

export const RECORDED_RESULT_NOTE =
  "Match result is already recorded. Finalizing will sync and normalize your tracked team's events without modifying the score.";

export const FINALIZATION_FAILED_ERROR =
  "Failed to finalize match. Please verify connection and try again.";

export const FINALIZATION_ABORTED_ERROR =
  "Request timed out or was cancelled. Please check backend sync and retry.";

export const RESULT_LOOKUP_FAILED_ERROR =
  "Unable to verify current match result status. Please check your connection and try again.";

const SCORE_INPUT_PATTERN = /^\d+$/;
const TEMPERATURE_INPUT_PATTERN = /^-?\d+(\.\d+)?$/;

/** Final scores of both teams of a match. */
export interface ScoreTotals {
  homeScore: number;
  guestScore: number;
}

/** Match score fields as stored locally or returned by the backend. */
export interface MatchScoreFields {
  homeScore?: number | null;
  guestScore?: number | null;
}

/** A match whose result has been recorded with finite scores. */
export type RecordedResult<T extends MatchScoreFields> = T & ScoreTotals;

/** Match result fields, including the optional temperature. */
export interface MatchResultFields extends MatchScoreFields {
  temperature?: number | null;
}

/** Match result as recorded, or about to be recorded, on the backend. */
export interface RecordedMatchResult extends ScoreTotals {
  temperature: number | null;
}

/** Outcome of parsing the optional temperature input. */
export interface ParsedTemperatureInput {
  isValid: boolean;
  value: number | null;
}

/** Local records required to aggregate scores from tracked game events. */
export interface EventScoreSource {
  lineups: readonly Pick<MatchLineupLookup, "id" | "playerRosterId">[];
  rosters: readonly Pick<PlayerRosterLookup, "id" | "teamId">[];
  definitions: readonly Pick<
    EventDefinitionLookup,
    "id" | "isPositive" | "score"
  >[];
  events: readonly Pick<
    GameEvent,
    "matchLineupId" | "eventDefinitionId" | "score"
  >[];
  homeTeamId?: string | null;
  guestTeamId?: string | null;
  activeTeamId?: string | null;
}

interface ScoringDefinition {
  score: number;
  isPositive: boolean;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Returns `true` when both match scores are recorded as finite numbers.
 */
export const hasRecordedMatchResult = <T extends MatchScoreFields>(
  match: T | null | undefined,
): match is RecordedResult<T> =>
  isFiniteNumber(match?.homeScore) && isFiniteNumber(match?.guestScore);

/**
 * Extracts the recorded result of a match; a missing or non-finite temperature
 * becomes `null`.
 */
export const toRecordedMatchResult = (
  match: RecordedResult<MatchResultFields>,
): RecordedMatchResult => ({
  homeScore: match.homeScore,
  guestScore: match.guestScore,
  temperature: isFiniteNumber(match.temperature) ? match.temperature : null,
});

/**
 * Resolves the live (Redux) scores used when no event-based score is available.
 */
export const toFallbackScores = (
  homeScore?: number | null,
  guestScore?: number | null,
): ScoreTotals => ({
  homeScore: homeScore ?? 0,
  guestScore: guestScore ?? 0,
});

/**
 * Formats a stored temperature for the temperature input ("" when missing).
 */
export const formatTemperatureInput = (temperature: unknown): string =>
  isFiniteNumber(temperature) ? String(temperature) : "";

/**
 * Returns `true` for a non-negative integer score input.
 */
export const isValidScoreInput = (value: string): boolean =>
  SCORE_INPUT_PATTERN.test(value.trim());

/**
 * Parses the optional temperature input; an empty input is valid (`null`).
 */
export const parseTemperatureInput = (
  input: string,
): ParsedTemperatureInput => {
  const trimmed = input.trim();
  if (trimmed === "") return { isValid: true, value: null };
  if (!TEMPERATURE_INPUT_PATTERN.test(trimmed)) {
    return { isValid: false, value: null };
  }
  const value = Number(trimmed);
  return Number.isFinite(value)
    ? { isValid: true, value }
    : { isValid: false, value: null };
};

/**
 * Returns `true` when the editable score and temperature inputs are valid.
 */
export const areEditableResultInputsValid = (
  homeScoreInput: string,
  guestScoreInput: string,
  temperature: ParsedTemperatureInput,
): boolean =>
  isValidScoreInput(homeScoreInput) &&
  isValidScoreInput(guestScoreInput) &&
  temperature.isValid;

/**
 * Converts validated editable inputs into the result to record.
 */
export const parseEditableResult = (
  homeScoreInput: string,
  guestScoreInput: string,
  temperature: ParsedTemperatureInput,
): RecordedMatchResult => ({
  homeScore: Number.parseInt(homeScoreInput.trim(), 10),
  guestScore: Number.parseInt(guestScoreInput.trim(), 10),
  temperature: temperature.value,
});

/**
 * Applies a stepper delta to a score input, clamping the result at zero.
 */
export const stepScoreInput = (current: string, delta: number): string => {
  const parsed = Number.parseInt(current, 10);
  const safeValue = Number.isNaN(parsed) ? 0 : parsed;
  return String(Math.max(0, safeValue + delta));
};

/**
 * Maps a finalization failure onto a user-facing error message.
 */
export const getFinalizationErrorMessage = (err: unknown): string => {
  if (!(err instanceof Error)) return FINALIZATION_FAILED_ERROR;
  return err.name === "AbortError" ? FINALIZATION_ABORTED_ERROR : err.message;
};

const resolveDefinitionPolarity = (
  definition: Pick<EventDefinitionLookup, "isPositive">,
): boolean =>
  Boolean(
    definition.isPositive ??
    (definition as unknown as Record<string, unknown>).ispositive,
  );

const buildScoringDefinitionMap = (
  definitions: EventScoreSource["definitions"],
): Map<string, ScoringDefinition> =>
  new Map(
    definitions.map((definition) => [
      definition.id,
      {
        score: definition.score ?? 0,
        isPositive: resolveDefinitionPolarity(definition),
      },
    ]),
  );

const buildLineupTeamMap = (
  lineups: EventScoreSource["lineups"],
  rosters: EventScoreSource["rosters"],
  activeTeamId?: string | null,
): Map<string, string> => {
  const rosterTeamMap = new Map(
    rosters.map((roster) => [roster.id, roster.teamId]),
  );
  const lineupTeamMap = new Map<string, string>();

  for (const lineup of lineups) {
    const rosterTeamId = lineup.playerRosterId
      ? rosterTeamMap.get(lineup.playerRosterId)
      : undefined;
    const teamId = rosterTeamId ?? activeTeamId;
    if (teamId) lineupTeamMap.set(lineup.id, teamId);
  }

  return lineupTeamMap;
};

const isHomeTeamLineup = (
  lineupTeamId: string | null | undefined,
  source: Pick<EventScoreSource, "homeTeamId" | "guestTeamId" | "activeTeamId">,
): boolean => {
  if (source.homeTeamId) return lineupTeamId === source.homeTeamId;
  if (source.guestTeamId) return lineupTeamId !== source.guestTeamId;
  return lineupTeamId === source.activeTeamId;
};

/**
 * Aggregates final scores from tracked scoring events.
 *
 * Positive events score for the team of the acting lineup, negative events
 * (e.g. a conceded goal) score for the opponent. The event's own score wins
 * over its definition's score. Returns `null` when no scoring event exists.
 */
export const calculateEventBasedScores = (
  source: EventScoreSource,
): ScoreTotals | null => {
  const definitionById = buildScoringDefinitionMap(source.definitions);
  const lineupTeamMap = buildLineupTeamMap(
    source.lineups,
    source.rosters,
    source.activeTeamId,
  );
  const totals: ScoreTotals = { homeScore: 0, guestScore: 0 };
  let hasScoringEvent = false;

  for (const event of source.events) {
    const definition = definitionById.get(event.eventDefinitionId);
    if (!definition || !isScoringEvent(event, definition)) continue;

    hasScoringEvent = true;
    const score = event.score ?? definition.score;
    const lineupTeamId =
      lineupTeamMap.get(event.matchLineupId) ?? source.activeTeamId;
    const scoresForHome =
      definition.isPositive === isHomeTeamLineup(lineupTeamId, source);

    if (scoresForHome) {
      totals.homeScore += score;
    } else {
      totals.guestScore += score;
    }
  }

  return hasScoringEvent ? totals : null;
};
