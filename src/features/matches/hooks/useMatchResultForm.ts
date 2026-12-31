import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { useAppSelector } from "../../../hooks/hooks";
import { apiClient } from "../../../api/client";
import {
  db,
  type MatchLookup,
  type PlayerRosterLookup,
} from "../../../db/ttaDatabase";
import { persistDraftMatchResult } from "../../../db/draftMatchResultService";
import {
  EMPTY_SPORT_CONFIG_SVGS,
  loadTournamentSportConfigSvgs,
  type SportConfigSvgs,
} from "../../../db/sportConfigSvgService";
import { matchFinalizationService } from "../../../services/matchFinalizationService";
import {
  areEditableResultInputsValid,
  calculateEventBasedScores,
  formatTemperatureInput,
  getFinalizationErrorMessage,
  hasRecordedMatchResult,
  parseEditableResult,
  parseTemperatureInput,
  RESULT_LOOKUP_FAILED_ERROR,
  stepScoreInput,
  toFallbackScores,
  toRecordedMatchResult,
  type RecordedMatchResult,
  type ScoreTotals,
} from "../utils/matchResultHelpers";

/** Context of a successfully finalized match, used to open its report. */
export interface FinalizedMatchContext extends SportConfigSvgs {
  matchId: string;
  teamId: string;
  reviewVideoUrl: string | null;
}

export interface UseMatchResultFormOptions {
  onFinalized: (context: FinalizedMatchContext) => void;
}

export interface MatchResultFormState {
  homeScoreInput: string;
  guestScoreInput: string;
  temperatureInput: string;
  /** `true` while the current match result status is being verified. */
  isCheckingResult: boolean;
  /** Result already recorded on the backend (read-only mode), or `null`. */
  recordedResult: RecordedMatchResult | null;
  /** `true` when the match result is already recorded (read-only mode). */
  isResultAlreadyRecorded: boolean;
  /** Set when the result status could not be verified; submission is blocked. */
  resultLookupError: string | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  isValidTemperature: boolean;
  isFormValid: boolean;
  areResultInputsDisabled: boolean;
  changeHomeScore: (value: string) => void;
  changeGuestScore: (value: string) => void;
  changeTemperature: (value: string) => void;
  stepHomeScore: (delta: number) => void;
  stepGuestScore: (delta: number) => void;
  retryResultCheck: () => void;
  submit: () => Promise<void>;
}

type TeamSides = Pick<MatchLookup, "homeTeamId" | "guestTeamId">;

/** Current result status of a match, resolved before any submission. */
type MatchResultStatus =
  | {
      kind: "recorded";
      result: RecordedMatchResult;
      reviewVideoUrl: string | null;
    }
  | {
      kind: "absent";
      teams: TeamSides;
      storedTemperature: number | null | undefined;
      reviewVideoUrl: string | null;
    }
  | { kind: "unknown" };

interface ResultInitializationHandlers {
  isCancelled: () => boolean;
  onReviewVideoUrl: (reviewVideoUrl: string | null) => void;
  onRecordedResult: (result: RecordedMatchResult) => void;
  onAbsentResult: (storedTemperature: number | null | undefined) => void;
  onEventScores: (scores: ScoreTotals | null) => void;
  onLookupFailed: () => void;
}

const loadRosters = (rosterIds: string[]): Promise<PlayerRosterLookup[]> =>
  rosterIds.length > 0
    ? db.playerrosters.where("id").anyOf(rosterIds).toArray()
    : Promise.resolve([]);

/**
 * Aggregates scores from the tracked events stored in IndexedDB, or returns
 * `null` when no lineup or scoring event exists.
 */
const loadEventBasedScores = async (
  matchId: string,
  activeTeamId: string | null,
  teams: TeamSides,
): Promise<ScoreTotals | null> => {
  const lineups = await db.matchlineups
    .where("matchId")
    .equals(matchId)
    .toArray();
  if (lineups.length === 0) return null;

  const rosterIds = lineups
    .map((lineup) => lineup.playerRosterId)
    .filter((id): id is string => Boolean(id));

  const [rosters, definitions, events] = await Promise.all([
    loadRosters(rosterIds),
    db.eventdefinitions.toArray(),
    db.gameevents
      .where("matchLineupId")
      .anyOf(lineups.map((lineup) => lineup.id))
      .toArray(),
  ]);

  return calculateEventBasedScores({
    lineups,
    rosters,
    definitions,
    events,
    homeTeamId: teams.homeTeamId,
    guestTeamId: teams.guestTeamId,
    activeTeamId,
  });
};

/**
 * Event-based scores for the editable form; a failed event query yields `null`
 * so the form keeps its live (Redux) score fallback.
 */
const loadEventScoresOrNull = async (
  matchId: string,
  activeTeamId: string | null,
  teams: TeamSides,
): Promise<ScoreTotals | null> => {
  try {
    return await loadEventBasedScores(matchId, activeTeamId, teams);
  } catch (err) {
    console.error("Failed to calculate initial match scores from events:", err);
    return null;
  }
};

const fetchServerMatch = async (matchId: string): Promise<MatchLookup> => {
  const match = await apiClient.get<MatchLookup>(`/Matches/${matchId}`);
  if (!match?.id) {
    throw new Error(`Match ${matchId} was not returned by the server.`);
  }
  return match;
};

/**
 * An explicit `null` of the server means that the match has no video (any more),
 * so the local URL only counts if the server has said nothing.
 */
const resolveReviewVideoUrl = (
  serverUrl: string | null | undefined,
  localUrl: string | null | undefined,
): string | null =>
  serverUrl === undefined ? (localUrl ?? null) : serverUrl;

/**
 * Resolves whether the match result is already recorded: the local draft
 * record first, then the current server match (mirrored into the local draft
 * once it holds a result). Rejects when either lookup fails.
 *
 * `knownServerUrl` is the review video URL of an earlier server answer. The
 * local record may be older, because finalization mirrors only the scores.
 */
const lookupMatchResultStatus = async (
  matchId: string,
  knownServerUrl?: string | null,
): Promise<MatchResultStatus> => {
  const localMatch = await db.matches.get(matchId);
  if (hasRecordedMatchResult(localMatch)) {
    return {
      kind: "recorded",
      result: toRecordedMatchResult(localMatch),
      reviewVideoUrl: resolveReviewVideoUrl(
        knownServerUrl,
        localMatch.reviewVideoUrl,
      ),
    };
  }

  const remoteMatch = await fetchServerMatch(matchId);
  const reviewVideoUrl = resolveReviewVideoUrl(
    remoteMatch.reviewVideoUrl,
    localMatch?.reviewVideoUrl,
  );
  if (hasRecordedMatchResult(remoteMatch)) {
    const result = toRecordedMatchResult(remoteMatch);
    await persistDraftMatchResult(matchId, { ...result, reviewVideoUrl });
    return { kind: "recorded", result, reviewVideoUrl };
  }

  return {
    kind: "absent",
    teams: localMatch ?? remoteMatch,
    storedTemperature: remoteMatch.temperature ?? localMatch?.temperature,
    reviewVideoUrl,
  };
};

/**
 * Never treats an unverifiable status as "no result recorded": a failed lookup
 * resolves to `unknown`, which blocks submission until a retry succeeds.
 */
const resolveMatchResultStatus = async (
  matchId: string,
  knownServerUrl?: string | null,
): Promise<MatchResultStatus> => {
  try {
    return await lookupMatchResultStatus(matchId, knownServerUrl);
  } catch (err) {
    console.error("Failed to verify the current match result status:", err);
    return { kind: "unknown" };
  }
};

/**
 * Phase 1 verifies the result status; phase 2 (editable mode only) aggregates
 * scores from the tracked events. A recorded result is never replaced by
 * event-based scores.
 */
const initializeMatchResult = async (
  matchId: string,
  activeTeamId: string | null,
  handlers: ResultInitializationHandlers,
): Promise<void> => {
  const status = await resolveMatchResultStatus(matchId);
  if (handlers.isCancelled()) return;

  if (status.kind === "unknown") {
    handlers.onLookupFailed();
    return;
  }

  handlers.onReviewVideoUrl(status.reviewVideoUrl);
  if (status.kind === "recorded") {
    handlers.onRecordedResult(status.result);
    return;
  }

  handlers.onAbsentResult(status.storedTemperature);
  const scores = await loadEventScoresOrNull(
    matchId,
    activeTeamId,
    status.teams,
  );
  if (!handlers.isCancelled()) handlers.onEventScores(scores);
};

/**
 * Loads the sport configuration SVGs BEFORE finalization purges the local
 * match record that links to the tournament.
 */
const loadFinalizationSvgs = async (
  matchId: string,
): Promise<SportConfigSvgs> => {
  try {
    const match = await db.matches.get(matchId);
    return await loadTournamentSportConfigSvgs(match?.tournamentId);
  } catch (err) {
    console.error("Failed to load sport config SVGs on finalize:", err);
    return { ...EMPTY_SPORT_CONFIG_SVGS };
  }
};

/**
 * Form state of the match result finalization dialog. Mount it only while the
 * dialog is open: every mount starts a fresh form and result check.
 */
export const useMatchResultForm = ({
  onFinalized,
}: UseMatchResultFormOptions): MatchResultFormState => {
  const { user } = useAuth0();
  const currentUserId = user?.sub ?? user?.email;
  const { activeMatchId, activeTeamId, homeScore, guestScore } =
    useAppSelector((state) => state.match);

  const [homeScoreInput, setHomeScoreInput] = useState(
    () => toFallbackScores(homeScore, guestScore).homeScore.toString(),
  );
  const [guestScoreInput, setGuestScoreInput] = useState(
    () => toFallbackScores(homeScore, guestScore).guestScore.toString(),
  );
  const [temperatureInput, setTemperatureInput] = useState("");
  const [isCheckingResult, setIsCheckingResult] = useState(() =>
    Boolean(activeMatchId),
  );
  const [recordedResult, setRecordedResult] =
    useState<RecordedMatchResult | null>(null);
  const [resultLookupError, setResultLookupError] = useState<string | null>(
    null,
  );
  const [resultCheckAttempt, setResultCheckAttempt] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Starts `false` on every mount and is never reset, so a Retry of the
  // result check never overwrites scores the user already entered.
  const hasUserEditedScoresRef = useRef(false);
  const isMountedRef = useRef(true);
  // Kept from the result check, because finalization purges the local match.
  const reviewVideoUrlRef = useRef<string | null>(null);
  const fallbackScoresRef = useRef<ScoreTotals>(
    toFallbackScores(homeScore, guestScore),
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    fallbackScoresRef.current = toFallbackScores(homeScore, guestScore);
  }, [homeScore, guestScore]);

  const applyRecordedResult = useCallback((result: RecordedMatchResult) => {
    setRecordedResult(result);
    setHomeScoreInput(String(result.homeScore));
    setGuestScoreInput(String(result.guestScore));
    setTemperatureInput(formatTemperatureInput(result.temperature));
  }, []);

  useEffect(() => {
    if (!activeMatchId) return;

    let isCancelled = false;

    const applyScores = (scores: ScoreTotals) => {
      if (isCancelled || hasUserEditedScoresRef.current) return;
      setHomeScoreInput(String(scores.homeScore));
      setGuestScoreInput(String(scores.guestScore));
    };

    void initializeMatchResult(activeMatchId, activeTeamId, {
      isCancelled: () => isCancelled,
      onReviewVideoUrl: (reviewVideoUrl) => {
        reviewVideoUrlRef.current = reviewVideoUrl;
      },
      onRecordedResult: (result) => {
        applyRecordedResult(result);
        setIsCheckingResult(false);
      },
      onAbsentResult: (storedTemperature) => {
        const formatted = formatTemperatureInput(storedTemperature);
        setTemperatureInput((current) => current || formatted);
        setIsCheckingResult(false);
      },
      onEventScores: (scores) =>
        applyScores(scores ?? fallbackScoresRef.current),
      onLookupFailed: () => {
        setResultLookupError(RESULT_LOOKUP_FAILED_ERROR);
        setIsCheckingResult(false);
      },
    });

    return () => {
      isCancelled = true;
    };
  }, [activeMatchId, activeTeamId, resultCheckAttempt, applyRecordedResult]);

  const isResultAlreadyRecorded = recordedResult !== null;
  const parsedTemperature = parseTemperatureInput(temperatureInput);
  const isReadyToSubmit =
    !isSubmitting && !isCheckingResult && resultLookupError === null;
  // A recorded result is submitted as stored: the editable input rules (e.g.
  // the decimal-only temperature format) never apply to it.
  const isFormValid =
    isReadyToSubmit &&
    (isResultAlreadyRecorded ||
      areEditableResultInputsValid(
        homeScoreInput,
        guestScoreInput,
        parsedTemperature,
      ));

  const editScores = (
    setter: (update: (current: string) => string) => void,
    update: (current: string) => string,
  ) => {
    hasUserEditedScoresRef.current = true;
    setter(update);
  };

  const retryResultCheck = () => {
    if (!activeMatchId || isCheckingResult) return;
    setResultLookupError(null);
    setIsCheckingResult(true);
    setResultCheckAttempt((attempt) => attempt + 1);
  };

  /**
   * Re-verifies the result status (local draft, then server) after a failed
   * finalization: `PUT /result` may have succeeded before a later step failed,
   * even when mirroring it into the local draft failed too.
   */
  const recheckResultAfterFailure = async (matchId: string): Promise<void> => {
    const status = await resolveMatchResultStatus(
      matchId,
      reviewVideoUrlRef.current,
    );
    if (!isMountedRef.current) return;

    if (status.kind === "recorded") {
      reviewVideoUrlRef.current = status.reviewVideoUrl;
      applyRecordedResult(status.result);
    } else if (status.kind === "unknown") {
      setResultLookupError(RESULT_LOOKUP_FAILED_ERROR);
    }
  };

  const handleFinalizationFailure = async (
    matchId: string,
    err: unknown,
  ): Promise<void> => {
    console.error("Failed to finalize match:", err);
    if (!isMountedRef.current) return;

    setErrorMessage(getFinalizationErrorMessage(err));
    if (!isResultAlreadyRecorded) await recheckResultAfterFailure(matchId);
    if (isMountedRef.current) setIsSubmitting(false);
  };

  const submit = async (): Promise<void> => {
    if (!isFormValid || !activeMatchId || !activeTeamId) return;

    const matchId = activeMatchId;
    const teamId = activeTeamId;
    const result =
      recordedResult ??
      parseEditableResult(homeScoreInput, guestScoreInput, parsedTemperature);
    setIsSubmitting(true);
    setErrorMessage(null);

    const svgs = await loadFinalizationSvgs(matchId);

    try {
      await matchFinalizationService.finalizeMatch({
        matchId,
        activeTeamId: teamId,
        homeScore: result.homeScore,
        guestScore: result.guestScore,
        temperature: result.temperature,
        userId: currentUserId,
        skipResultUpdate: isResultAlreadyRecorded,
      });
      onFinalized({
        matchId,
        teamId,
        reviewVideoUrl: reviewVideoUrlRef.current,
        ...svgs,
      });
    } catch (err) {
      await handleFinalizationFailure(matchId, err);
    }
  };

  return {
    homeScoreInput,
    guestScoreInput,
    temperatureInput,
    isCheckingResult,
    recordedResult,
    isResultAlreadyRecorded,
    resultLookupError,
    isSubmitting,
    errorMessage,
    isValidTemperature: isResultAlreadyRecorded || parsedTemperature.isValid,
    isFormValid,
    areResultInputsDisabled: !isReadyToSubmit || isResultAlreadyRecorded,
    changeHomeScore: (value) => editScores(setHomeScoreInput, () => value),
    changeGuestScore: (value) => editScores(setGuestScoreInput, () => value),
    changeTemperature: setTemperatureInput,
    stepHomeScore: (delta) =>
      editScores(setHomeScoreInput, (current) =>
        stepScoreInput(current, delta),
      ),
    stepGuestScore: (delta) =>
      editScores(setGuestScoreInput, (current) =>
        stepScoreInput(current, delta),
      ),
    retryResultCheck,
    submit,
  };
};
