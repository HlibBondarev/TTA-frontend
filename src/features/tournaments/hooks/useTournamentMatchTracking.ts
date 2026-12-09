import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { sportService } from "../../../services/sportService";
import { userMatchService } from "../../../services/userMatchService";
import {
  checkUnfinishedMatch,
  deleteLocalMatchEntitiesForUser,
  StaleUserError,
} from "../../../services/hydrationService";
import { db } from "../../../db/ttaDatabase";
import type {
  MatchWithDetailsResponse,
  TournamentResponse,
} from "../../../services/tournamentService";
import {
  getErrorMessage,
  isStaleOperationError,
} from "../utils/tournamentHelpers";
import {
  resolveTrackingConfiguration,
  UNFINISHED_MATCH_NOTICE,
  validateTrackingRequest,
  type TrackingTarget,
} from "../utils/trackingHelpers";

const TRACKING_START_ERROR =
  "Failed to start tracking this tournament match. Please try again.";

export type StartTournamentMatchHandler = (
  matchId: string,
  sportId: string,
  configurationId: string,
  activePlayersLimit: number,
  selectedTeamId: string,
  maxPersonalFouls?: number | null,
) => Promise<void>;

export interface TrackingSubmission {
  matchId: string;
  teamId: string;
}

export interface UseTournamentMatchTrackingOptions {
  tournament: Pick<TournamentResponse, "sportId" | "configurationId">;
  currentUserId?: string;
  hasUnfinishedMatch: boolean;
  onStartTournamentMatch: StartTournamentMatchHandler;
}

export interface UseTournamentMatchTrackingResult {
  submitting: TrackingSubmission | null;
  trackingError: string | null;
  dismissTrackingError: () => void;
  handleStartTracking: (
    match: MatchWithDetailsResponse,
    teamId: string,
    lineupSize: number,
  ) => Promise<void>;
}

const hasLocalMatchRecord = async (matchId: string): Promise<boolean> => {
  try {
    return Boolean(await db.matches.get(matchId));
  } catch (err) {
    console.warn(`Failed to inspect local record of match ${matchId}:`, err);
    return true;
  }
};

/**
 * Removes local IndexedDB entities created by a failed tracking launch.
 * Never touches the backend: real tournament matches must not be deleted remotely.
 */
const cleanupFailedLaunch = async (
  matchId: string,
  userId: string | undefined,
): Promise<void> => {
  try {
    await deleteLocalMatchEntitiesForUser(matchId, userId);
  } catch (cleanupErr) {
    console.warn(`Local cleanup for match ${matchId} failed:`, cleanupErr);
  }
};

const fetchTrackingConfiguration = async (target: TrackingTarget) => {
  const configurations = await sportService.getSportConfigurations(
    target.sportId,
  );
  return resolveTrackingConfiguration(configurations, target.configurationId);
};

/**
 * Launches TTA tracking for a tournament match team: resolves the sport configuration,
 * links the user to (match, team) and activates the session via the provided start handler.
 */
export function useTournamentMatchTracking({
  tournament,
  currentUserId,
  hasUnfinishedMatch,
  onStartTournamentMatch,
}: UseTournamentMatchTrackingOptions): UseTournamentMatchTrackingResult {
  const [submitting, setSubmitting] = useState<TrackingSubmission | null>(null);
  const [trackingError, setTrackingError] = useState<string | null>(null);
  const isSubmittingRef = useRef(false);
  const currentUserIdRef = useRef(currentUserId);

  useLayoutEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  const dismissTrackingError = useCallback(() => setTrackingError(null), []);

  const handleStartTracking = useCallback(
    async (
      match: MatchWithDetailsResponse,
      teamId: string,
      lineupSize: number,
    ) => {
      if (isSubmittingRef.current) return;

      const validation = validateTrackingRequest({
        match,
        teamId,
        tournament,
        hasUnfinishedMatch,
        lineupSize,
      });
      if (!validation.ok) {
        setTrackingError(validation.error);
        return;
      }

      const { target } = validation;
      const initiatedUserId = currentUserId;
      const verifyFreshness = () => {
        if (currentUserIdRef.current !== initiatedUserId) {
          throw new StaleUserError();
        }
      };

      isSubmittingRef.current = true;
      setSubmitting({ matchId: target.matchId, teamId: target.teamId });
      setTrackingError(null);

      let shouldCleanupLocally = false;
      try {
        const config = await fetchTrackingConfiguration(target);
        verifyFreshness();

        if (await checkUnfinishedMatch(initiatedUserId)) {
          throw new Error(UNFINISHED_MATCH_NOTICE);
        }
        verifyFreshness();

        const hadLocalRecord = await hasLocalMatchRecord(target.matchId);
        verifyFreshness();
        await userMatchService.catchMatch(target.matchId, target.teamId);
        shouldCleanupLocally = !hadLocalRecord;
        verifyFreshness();

        await onStartTournamentMatch(
          target.matchId,
          target.sportId,
          target.configurationId,
          config.activePlayersLimit,
          target.teamId,
          config.maxPersonalFouls,
        );
      } catch (err) {
        if (shouldCleanupLocally) {
          await cleanupFailedLaunch(target.matchId, initiatedUserId);
        }
        if (
          isStaleOperationError(err) ||
          currentUserIdRef.current !== initiatedUserId
        ) {
          return;
        }
        console.error("Failed to start tournament match tracking:", err);
        setTrackingError(getErrorMessage(err, TRACKING_START_ERROR));
      } finally {
        isSubmittingRef.current = false;
        setSubmitting(null);
      }
    },
    [tournament, currentUserId, hasUnfinishedMatch, onStartTournamentMatch],
  );

  return {
    submitting,
    trackingError,
    dismissTrackingError,
    handleStartTracking,
  };
}
