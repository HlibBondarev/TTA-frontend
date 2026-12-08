import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { sportService } from "../../../services/sportService";
import {
  tournamentService,
  type TournamentResponse,
} from "../../../services/tournamentService";
import { checkUnfinishedMatch } from "../../../services/hydrationService";
import type { SportLookup } from "../../../db/ttaDatabase";
import { ALL_SPORTS_FILTER, getErrorMessage } from "../utils/tournamentHelpers";

const TOURNAMENTS_LOAD_ERROR = "Failed to load tournaments.";

export interface UseTournamentsResult {
  sports: SportLookup[];
  selectedSportId: string;
  tournaments: TournamentResponse[];
  isLoading: boolean;
  errorMessage: string | null;
  hasUnfinishedMatch: boolean;
  isCheckingUnfinishedMatch: boolean;
  userSub?: string;
  currentUserId?: string;
  selectSport: (sportId: string) => void;
  retry: () => void;
}

/**
 * Loads the sports catalog once; failures are non-critical because sports only power the filter.
 */
function useSports(): SportLookup[] {
  const [sports, setSports] = useState<SportLookup[]>([]);

  useEffect(() => {
    let isMounted = true;
    sportService.getSports().then(
      (data) => {
        if (isMounted) setSports(data);
      },
      (err: unknown) => {
        console.warn("Failed to load sports for tournament filter:", err);
      },
    );
    return () => {
      isMounted = false;
    };
  }, []);

  return sports;
}

/**
 * Tracks whether the current user has an unfinished local match draft.
 */
function useUnfinishedMatchGuard(currentUserId?: string) {
  const [result, setResult] = useState<{
    userId?: string;
    hasUnfinishedMatch: boolean;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;
    checkUnfinishedMatch(currentUserId).then(
      (match) => {
        if (isMounted) {
          setResult({ userId: currentUserId, hasUnfinishedMatch: !!match });
        }
      },
      (err: unknown) => {
        console.error("Failed to check unfinished match:", err);
      },
    );
    return () => {
      isMounted = false;
    };
  }, [currentUserId]);

  const isChecked = result !== null && result.userId === currentUserId;
  return {
    hasUnfinishedMatch: isChecked && result.hasUnfinishedMatch,
    isCheckingUnfinishedMatch: !isChecked,
  };
}

/**
 * Loads tournaments filtered by sport discipline with stale-request protection.
 */
export function useTournaments(): UseTournamentsResult {
  const { user } = useAuth0();
  const userSub = user?.sub;
  const currentUserId = user?.sub ?? user?.email;

  const sports = useSports();
  const { hasUnfinishedMatch, isCheckingUnfinishedMatch } =
    useUnfinishedMatchGuard(currentUserId);

  const [selectedSportId, setSelectedSportId] =
    useState<string>(ALL_SPORTS_FILTER);
  const [reloadToken, setReloadToken] = useState(0);
  const [tournaments, setTournaments] = useState<TournamentResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestId === requestIdRef.current;

    const fetchTournaments = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const data = await tournamentService.getTournaments(
          selectedSportId || undefined,
          false,
        );
        if (isCurrent()) setTournaments(data);
      } catch (err) {
        if (!isCurrent()) return;
        setTournaments([]);
        setErrorMessage(getErrorMessage(err, TOURNAMENTS_LOAD_ERROR));
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    };

    void fetchTournaments();
  }, [selectedSportId, reloadToken]);

  const selectSport = useCallback((sportId: string) => {
    setSelectedSportId(sportId);
  }, []);

  const retry = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  return {
    sports,
    selectedSportId,
    tournaments,
    isLoading,
    errorMessage,
    hasUnfinishedMatch,
    isCheckingUnfinishedMatch,
    userSub,
    currentUserId,
    selectSport,
    retry,
  };
}
