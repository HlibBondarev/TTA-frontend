import { useCallback, useEffect, useRef, useState } from "react";
import {
  tournamentService,
  type MatchWithDetailsResponse,
  type RosterPlayerResponse,
  type TeamResponse,
} from "../../../services/tournamentService";
import {
  getErrorMessage,
  sortPlayersByNumber,
} from "../utils/tournamentHelpers";
import type { MatchLineups } from "../utils/trackingHelpers";
import { useLazyResource, type LazyResourceEntries } from "./useLazyResource";

const DETAILS_LOAD_ERROR = "Failed to load tournament details.";
const ROSTER_LOAD_ERROR = "Failed to load team roster.";
const LINEUP_LOAD_ERROR = "Failed to load match lineups.";

export interface UseTournamentDetailsResult {
  matches: MatchWithDetailsResponse[];
  teams: TeamResponse[];
  isLoading: boolean;
  errorMessage: string | null;
  retry: () => void;
  rosters: LazyResourceEntries<RosterPlayerResponse[]>;
  loadRoster: (teamId: string) => void;
  lineups: LazyResourceEntries<MatchLineups>;
  loadLineups: (matchId: string) => void;
}

/**
 * Loads tournament matches and teams in parallel and lazily caches team rosters and match lineups.
 */
export function useTournamentDetails(
  tournamentId: string,
): UseTournamentDetailsResult {
  const [matches, setMatches] = useState<MatchWithDetailsResponse[]>([]);
  const [teams, setTeams] = useState<TeamResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestId === requestIdRef.current;

    const fetchDetails = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const [matchData, teamData] = await Promise.all([
          tournamentService.getTournamentMatches(tournamentId),
          tournamentService.getTournamentTeams(tournamentId),
        ]);
        if (!isCurrent()) return;
        setMatches(matchData);
        setTeams(teamData);
      } catch (err) {
        if (!isCurrent()) return;
        setMatches([]);
        setTeams([]);
        setErrorMessage(getErrorMessage(err, DETAILS_LOAD_ERROR));
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    };

    void fetchDetails();
  }, [tournamentId, reloadToken]);

  const retry = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const rosterLoader = useCallback(
    async (teamId: string) =>
      sortPlayersByNumber(
        await tournamentService.getTeamRoster(tournamentId, teamId),
      ),
    [tournamentId],
  );

  const lineupLoader = useCallback(
    async (matchId: string): Promise<MatchLineups> => {
      const match = matches.find((m) => m.id === matchId);
      if (!match?.homeTeamId || !match.guestTeamId) {
        throw new Error("Match teams are missing.");
      }
      const [home, guest] = await Promise.all([
        tournamentService.getMatchLineup(matchId, match.homeTeamId),
        tournamentService.getMatchLineup(matchId, match.guestTeamId),
      ]);
      return {
        home: sortPlayersByNumber(home),
        guest: sortPlayersByNumber(guest),
      };
    },
    [matches],
  );

  const { entries: rosters, load: loadRoster } = useLazyResource(
    rosterLoader,
    ROSTER_LOAD_ERROR,
  );
  const { entries: lineups, load: loadLineups } = useLazyResource(
    lineupLoader,
    LINEUP_LOAD_ERROR,
  );

  return {
    matches,
    teams,
    isLoading,
    errorMessage,
    retry,
    rosters,
    loadRoster,
    lineups,
    loadLineups,
  };
}
