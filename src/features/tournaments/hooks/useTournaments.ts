import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { sportService } from "../../../services/sportService";
import {
  tournamentService,
  type TournamentResponse,
} from "../../../services/tournamentService";
import { checkUnfinishedMatch } from "../../../services/hydrationService";
import { userService } from "../../../services/userService";
import type { SportLookup } from "../../../db/ttaDatabase";
import { ALL_SPORTS_FILTER, getErrorMessage } from "../utils/tournamentHelpers";

const TOURNAMENTS_LOAD_ERROR = "Failed to load tournaments.";
const SPORTS_LOAD_ERROR = "Failed to load sports filter.";

export interface UseTournamentsResult {
  sports: SportLookup[];
  sportsError: string | null;
  selectedSportId: string;
  tournaments: TournamentResponse[];
  isLoading: boolean;
  errorMessage: string | null;
  hasUnfinishedMatch: boolean;
  isCheckingUnfinishedMatch: boolean;
  /**
   * Global administrator flag of the authenticated user. Fails closed: false while loading,
   * when `/users/me` fails, and immediately after an account switch.
   */
  isGlobalAdmin: boolean;
  userSub?: string;
  currentUserId?: string;
  selectSport: (sportId: string) => void;
  retry: () => void;
  retrySports: () => void;
}

interface UseSportsResult {
  sports: SportLookup[];
  sportsError: string | null;
  retrySports: () => void;
}

/**
 * Loads the sports catalog. Failures are non-critical because sports only power the filter
 * and sport names, so they are exposed with a retry action instead of blocking tournaments.
 */
function useSports(): UseSportsResult {
  const [sports, setSports] = useState<SportLookup[]>([]);
  const [sportsError, setSportsError] = useState<string | null>(null);
  const [sportsReloadToken, setSportsReloadToken] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestId === requestIdRef.current;

    const fetchSports = async () => {
      setSportsError(null);
      try {
        const data = await sportService.getSports();
        if (isCurrent()) setSports(data);
      } catch (err) {
        console.warn("Failed to load sports for tournament filter:", err);
        if (isCurrent()) {
          setSportsError(getErrorMessage(err, SPORTS_LOAD_ERROR));
        }
      }
    };

    void fetchSports();
  }, [sportsReloadToken]);

  const retrySports = useCallback(() => {
    setSportsReloadToken((token) => token + 1);
  }, []);

  return { sports, sportsError, retrySports };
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

interface CurrentUserRoleState {
  userSub: string;
  isGlobalAdmin: boolean;
}

/**
 * Resolves whether the authenticated user is a global administrator via `/users/me`.
 * The role is stored together with the user subject it was resolved for, so an account
 * switch immediately resets the flag to false and admin privileges never leak across
 * sessions. Failures fail closed and never block read-only tournament browsing.
 */
function useCurrentUserRole(userSub?: string): boolean {
  const [role, setRole] = useState<CurrentUserRoleState | null>(null);

  useEffect(() => {
    if (!userSub) return;
    const controller = new AbortController();

    const resolveRole = async () => {
      let isGlobalAdmin = false;
      try {
        const currentUser = await userService.getCurrentUser(controller.signal);
        isGlobalAdmin = currentUser.isGlobalAdmin === true;
      } catch (err) {
        if (controller.signal.aborted) return;
        console.warn(
          "Failed to resolve the current user role; tournament tracking stays restricted:",
          err,
        );
      }
      if (!controller.signal.aborted) setRole({ userSub, isGlobalAdmin });
    };

    void resolveRole();

    return () => {
      controller.abort();
      // Forget the role once its subject ends, so an A -> B -> A switch stays fail-closed
      // until A's new lookup settles instead of reusing A's earlier result.
      setRole(null);
    };
  }, [userSub]);

  if (!userSub || role?.userSub !== userSub) return false;
  return role.isGlobalAdmin;
}

/**
 * Loads tournaments filtered by sport discipline with stale-request protection.
 */
export function useTournaments(): UseTournamentsResult {
  const { user } = useAuth0();
  const userSub = user?.sub;
  const currentUserId = user?.sub ?? user?.email;

  const { sports, sportsError, retrySports } = useSports();
  const { hasUnfinishedMatch, isCheckingUnfinishedMatch } =
    useUnfinishedMatchGuard(currentUserId);
  const isGlobalAdmin = useCurrentUserRole(userSub);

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
    sportsError,
    selectedSportId,
    tournaments,
    isLoading,
    errorMessage,
    hasUnfinishedMatch,
    isCheckingUnfinishedMatch,
    isGlobalAdmin,
    userSub,
    currentUserId,
    selectSport,
    retry,
    retrySports,
  };
}
