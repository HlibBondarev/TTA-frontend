import type { SportConfigurationLookup } from "../../../db/ttaDatabase";
import type {
  MatchLineupResponse,
  MatchWithDetailsResponse,
  TournamentResponse,
} from "../../../services/tournamentService";
import { isValidActivePlayersLimit } from "./tournamentHelpers";

export const UNFINISHED_MATCH_NOTICE =
  "You have an active unfinished match session. Resume or discard it from the Hub before tracking a new tournament match.";
export const MISSING_IDENTITY_ERROR =
  "Match or team identity is missing. Tracking cannot be started.";
export const MISSING_TOURNAMENT_CONFIG_ERROR =
  "Tournament sport configuration is missing. Tracking cannot be started.";
export const EMPTY_LINEUP_ERROR =
  "The selected team has no lineup for this match. Tracking cannot be started.";
export const CONFIGURATION_NOT_FOUND_ERROR =
  "Tournament sport configuration was not found.";
export const INVALID_ACTIVE_PLAYERS_LIMIT_ERROR =
  "Tournament sport configuration is missing a valid active players limit.";
export const TRACKING_FORBIDDEN_ERROR =
  "Only the tournament organizer or a global administrator can track matches in this tournament.";

/**
 * Home and Guest lineups of a single match.
 */
export interface MatchLineups {
  home: MatchLineupResponse[];
  guest: MatchLineupResponse[];
}

/**
 * Fully validated identifiers required to launch TTA tracking.
 */
export interface TrackingTarget {
  matchId: string;
  teamId: string;
  sportId: string;
  configurationId: string;
}

export interface TrackingRequestInput {
  match: Pick<MatchWithDetailsResponse, "id">;
  teamId: string;
  tournament: Pick<TournamentResponse, "sportId" | "configurationId">;
  canTrack: boolean;
  hasUnfinishedMatch: boolean;
  lineupSize: number;
}

export type TrackingValidationResult =
  { ok: true; target: TrackingTarget } | { ok: false; error: string };

export interface TrackingConfiguration {
  activePlayersLimit: number;
  maxPersonalFouls?: number | null;
}

const fail = (error: string): TrackingValidationResult => ({
  ok: false,
  error,
});

/**
 * Validates all preconditions for launching tracking of a tournament match team.
 * Permission is checked first so unauthorized requests never reach the API.
 */
export const validateTrackingRequest = (
  input: TrackingRequestInput,
): TrackingValidationResult => {
  if (!input.canTrack) return fail(TRACKING_FORBIDDEN_ERROR);

  const matchId = input.match.id?.trim();
  const teamId = input.teamId.trim();
  const sportId = input.tournament.sportId?.trim();
  const configurationId = input.tournament.configurationId?.trim();

  if (!matchId || !teamId) return fail(MISSING_IDENTITY_ERROR);
  if (!sportId || !configurationId) {
    return fail(MISSING_TOURNAMENT_CONFIG_ERROR);
  }
  if (input.hasUnfinishedMatch) return fail(UNFINISHED_MATCH_NOTICE);
  if (input.lineupSize <= 0) return fail(EMPTY_LINEUP_ERROR);

  return { ok: true, target: { matchId, teamId, sportId, configurationId } };
};

/**
 * Finds the tournament configuration and validates its active players limit.
 * Throws a descriptive error when the configuration is missing or invalid.
 */
export const resolveTrackingConfiguration = (
  configurations: readonly SportConfigurationLookup[],
  configurationId: string,
): TrackingConfiguration => {
  const configuration = configurations.find((c) => c.id === configurationId);
  if (!configuration) throw new Error(CONFIGURATION_NOT_FOUND_ERROR);

  if (!isValidActivePlayersLimit(configuration.activePlayersLimit)) {
    throw new Error(INVALID_ACTIVE_PLAYERS_LIMIT_ERROR);
  }

  return {
    activePlayersLimit: configuration.activePlayersLimit,
    maxPersonalFouls: configuration.maxPersonalFouls,
  };
};

/**
 * Returns the lineup belonging to the given team of the match, or an empty list.
 */
export const getTeamLineup = (
  lineups: MatchLineups | undefined,
  match: Pick<MatchWithDetailsResponse, "homeTeamId" | "guestTeamId">,
  teamId: string,
): MatchLineupResponse[] => {
  if (!lineups) return [];
  if (teamId === match.homeTeamId) return lineups.home;
  if (teamId === match.guestTeamId) return lineups.guest;
  return [];
};

/**
 * Returns a user-facing reason explaining why tracking a team is unavailable, or null.
 */
export const getTrackingBlockReason = (
  hasUnfinishedMatch: boolean,
  lineupSize: number,
  teamName: string,
): string | null => {
  if (hasUnfinishedMatch) {
    return "Unavailable while an unfinished match session exists.";
  }
  if (lineupSize <= 0) {
    return `No lineup submitted for ${teamName} yet.`;
  }
  return null;
};
