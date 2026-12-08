import { apiClient } from "../api/client";
import type { components } from "../api/types";

export type TournamentResponse = components["schemas"]["TournamentResponse"];
export type TeamResponse = components["schemas"]["TeamResponse"];
export type MatchWithDetailsResponse =
  components["schemas"]["MatchWithDetailsResponse"];
export type RosterPlayerResponse =
  components["schemas"]["RosterPlayerResponse"];
export type MatchLineupResponse = components["schemas"]["MatchLineupResponse"];

/**
 * Normalizes list payloads: the API client resolves empty bodies to an empty object.
 */
const ensureArray = <T>(payload: T[] | null | undefined): T[] =>
  Array.isArray(payload) ? payload : [];

const getList = async <T>(endpoint: string): Promise<T[]> =>
  ensureArray(await apiClient.get<T[]>(endpoint));

/**
 * Read-only catalog service for tournaments, their teams, matches, rosters and match lineups.
 */
export const tournamentService = {
  /**
   * Retrieves tournaments, optionally filtered by sport discipline.
   *
   * @param sportId - Optional sport discipline identifier used as a filter.
   * @param includeJit - Whether to include just-in-time (Quick Start) tournaments. Defaults to false.
   */
  async getTournaments(
    sportId?: string,
    includeJit = false,
  ): Promise<TournamentResponse[]> {
    const normalizedSportId = sportId?.trim();
    const sportQuery = normalizedSportId
      ? `&sportId=${encodeURIComponent(normalizedSportId)}`
      : "";

    return await getList<TournamentResponse>(
      `/Tournaments?includeJit=${String(includeJit)}${sportQuery}`,
    );
  },

  /**
   * Retrieves teams participating in the specified tournament.
   */
  async getTournamentTeams(tournamentId: string): Promise<TeamResponse[]> {
    return await getList<TeamResponse>(
      `/Tournaments/${encodeURIComponent(tournamentId)}/teams`,
    );
  },

  /**
   * Retrieves all matches of the specified tournament with team details.
   */
  async getTournamentMatches(
    tournamentId: string,
  ): Promise<MatchWithDetailsResponse[]> {
    return await getList<MatchWithDetailsResponse>(
      `/Tournaments/${encodeURIComponent(tournamentId)}/matches`,
    );
  },

  /**
   * Retrieves the tournament roster of the specified team.
   */
  async getTeamRoster(
    tournamentId: string,
    teamId: string,
  ): Promise<RosterPlayerResponse[]> {
    return await getList<RosterPlayerResponse>(
      `/tournaments/${encodeURIComponent(tournamentId)}/rosters/${encodeURIComponent(teamId)}`,
    );
  },

  /**
   * Retrieves the lineup submitted by the specified team for a match.
   */
  async getMatchLineup(
    matchId: string,
    teamId: string,
  ): Promise<MatchLineupResponse[]> {
    return await getList<MatchLineupResponse>(
      `/Matches/${encodeURIComponent(matchId)}/teams/${encodeURIComponent(teamId)}/lineup`,
    );
  },
};
