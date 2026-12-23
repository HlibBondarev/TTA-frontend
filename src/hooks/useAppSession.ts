import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useAuth0 } from "@auth0/auth0-react";

import {
  setPresenceLimits,
  setMaxPersonalFouls,
} from "../features/playerpresences/store/presenceSlice";
import {
  setActiveMatch,
  setRecentActions,
} from "../features/matches/store/matchSlice";
import {
  hydrateMatchData,
  getMatchRecoveryState,
  recoverRecentActions,
  StaleUserError,
} from "../services/hydrationService";
import { setTokenGetter } from "../services/tokenService";
import { useCurrentUserRole } from "./useCurrentUserRole";
import type { RootState, AppDispatch } from "../store";

const isStaleRecoverySession = (
  currentUserId: string | undefined,
  initiatedUserId: string | undefined,
  currentSessionToken: number,
  resumeSessionToken: number,
): boolean => {
  if (currentUserId !== initiatedUserId) {
    console.warn(
      "Account changed during match recovery. Aborting session resumption.",
    );
    return true;
  }

  return currentSessionToken !== resumeSessionToken;
};

export function useAppSession() {
  const dispatch = useDispatch<AppDispatch>();
  const initStarted = useRef(false);
  const [isInitializing, setIsInitializing] = useState(true);

  const activeMatchId = useSelector(
    (state: RootState) => state.match.activeMatchId,
  );
  const isPeriodActive = useSelector(
    (state: RootState) => state.match.isPeriodActive,
  );
  const currentView = useSelector(
    (state: RootState) => state.navigation.currentView,
  );

  const {
    getAccessTokenSilently,
    isAuthenticated,
    isLoading,
    loginWithRedirect,
    user,
  } = useAuth0();

  const currentUserId = user?.sub ?? user?.email;
  const currentUserIdRef = useRef(currentUserId);
  const activeMatchIdRef = useRef(activeMatchId);
  const sessionTokenRef = useRef(0);

  useLayoutEffect(() => {
    if (currentUserIdRef.current !== currentUserId) {
      currentUserIdRef.current = currentUserId;
    }
  }, [currentUserId]);

  useLayoutEffect(() => {
    if (activeMatchIdRef.current !== activeMatchId) {
      activeMatchIdRef.current = activeMatchId;
    }
  }, [activeMatchId]);

  // Tab protection during active match session (even during inter-period breaks)
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (activeMatchId || isPeriodActive) {
        event.preventDefault();
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [activeMatchId, isPeriodActive]);

  useEffect(() => {
    if (isLoading) return;

    setTokenGetter(async () => {
      try {
        return await getAccessTokenSilently();
      } catch {
        return null;
      }
    });
  }, [isLoading, getAccessTokenSilently]);

  // Must stay below the effect above: effects run in order, and the role request needs the token getter.
  const isGlobalAdmin = useCurrentUserRole(user?.sub);

  useEffect(() => {
    if (initStarted.current) return;
    initStarted.current = true;

    setIsInitializing(false);
  }, []);

  const handleQuickStart = async (
    matchId: string,
    _sportId: string,
    _configurationId: string,
    activePlayersLimit: number,
    selectedTeamId: string,
    maxPersonalFouls?: number | null,
  ) => {
    const initiatedUserId = currentUserId;
    const startSessionToken = ++sessionTokenRef.current;

    dispatch(
      setPresenceLimits({
        limit: activePlayersLimit,
        period: 1,
        ...(maxPersonalFouls !== undefined ? { maxPersonalFouls } : {}),
      }),
    );

    const verifyFreshness = () => {
      if (currentUserIdRef.current !== initiatedUserId) {
        throw new StaleUserError();
      }
    };

    try {
      await hydrateMatchData(
        matchId,
        selectedTeamId,
        initiatedUserId,
        verifyFreshness,
      );
    } catch (error) {
      if (error instanceof StaleUserError) {
        console.warn(
          "Account changed during Quick Start hydration. Aborting session activation.",
        );
      } else {
        console.error("Hydration failed:", error);
      }
      throw error;
    }

    const assertStartUserUnchanged = () => {
      if (currentUserIdRef.current !== initiatedUserId) {
        console.warn(
          "Account changed during Quick Start hydration. Aborting session activation.",
        );
        throw new StaleUserError();
      }
    };

    assertStartUserUnchanged();
    if (sessionTokenRef.current !== startSessionToken) return;

    // Restore actions already recorded for this match (e.g. an existing tournament match).
    const recoveredActions = await recoverRecentActions(matchId);

    assertStartUserUnchanged();
    if (sessionTokenRef.current !== startSessionToken) return;

    activeMatchIdRef.current = matchId;
    dispatch(
      setActiveMatch({
        matchId,
        teamId: selectedTeamId,
      }),
    );

    if (recoveredActions.length > 0) {
      dispatch(setRecentActions(recoveredActions));
    }
  };

  const handleResumeMatch = async (matchId: string, teamId: string) => {
    const initiatedUserId = currentUserId;
    const resumeSessionToken = ++sessionTokenRef.current;
    try {
      const {
        recoveredPeriod,
        activePlayersLimit,
        maxPersonalFouls,
        refreshPromise,
      } = await getMatchRecoveryState(matchId, teamId);

      if (
        isStaleRecoverySession(
          currentUserIdRef.current,
          initiatedUserId,
          sessionTokenRef.current,
          resumeSessionToken,
        )
      ) {
        return;
      }

      const recoveredActions = await recoverRecentActions(matchId);

      if (
        isStaleRecoverySession(
          currentUserIdRef.current,
          initiatedUserId,
          sessionTokenRef.current,
          resumeSessionToken,
        )
      ) {
        return;
      }

      dispatch(
        setPresenceLimits({
          limit: activePlayersLimit,
          period: recoveredPeriod,
          ...(maxPersonalFouls !== undefined ? { maxPersonalFouls } : {}),
        }),
      );

      activeMatchIdRef.current = matchId;
      dispatch(
        setActiveMatch({
          matchId,
          teamId,
          periodNumber: recoveredPeriod,
        }),
      );

      if (refreshPromise) {
        void refreshPromise.then((refreshedConfig) => {
          const refreshedMaxFouls = refreshedConfig?.maxPersonalFouls;
          if (
            currentUserIdRef.current === initiatedUserId &&
            sessionTokenRef.current === resumeSessionToken &&
            activeMatchIdRef.current === matchId &&
            refreshedMaxFouls !== undefined &&
            refreshedMaxFouls !== maxPersonalFouls
          ) {
            dispatch(setMaxPersonalFouls(refreshedMaxFouls));
          }
        });
      }

      if (recoveredActions.length > 0) {
        dispatch(setRecentActions(recoveredActions));
      }
    } catch (error) {
      console.error("Session recovery failed (non-critical):", error);
      if (currentUserIdRef.current !== initiatedUserId) return;
      throw error;
    }
  };

  return {
    isInitializing,
    isLoading,
    isAuthenticated,
    loginWithRedirect,
    currentView,
    activeMatchId,
    isGlobalAdmin,
    handleQuickStart,
    handleStartMatch: handleQuickStart,
    handleResumeMatch,
  };
}
