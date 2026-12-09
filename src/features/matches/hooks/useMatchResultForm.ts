import { useEffect, useRef, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { useAppSelector } from "../../../hooks/hooks";
import {
  db,
  type MatchLookup,
  type PlayerRosterLookup,
} from "../../../db/ttaDatabase";
import {
  EMPTY_SPORT_CONFIG_SVGS,
  loadTournamentSportConfigSvgs,
  type SportConfigSvgs,
} from "../../../db/sportConfigSvgService";
import { matchFinalizationService } from "../../../services/matchFinalizationService";
import {
  calculateEventBasedScores,
  formatTemperatureInput,
  getFinalizationErrorMessage,
  hasRecordedMatchResult,
  isValidScoreInput,
  parseTemperatureInput,
  stepScoreInput,
  toFallbackScores,
  type RecordedResult,
  type ScoreTotals,
} from "../utils/matchResultHelpers";

/** Context of a successfully finalized match, used to open its report. */
export interface FinalizedMatchContext extends SportConfigSvgs {
  matchId: string;
  teamId: string;
}

export interface UseMatchResultFormOptions {
  onFinalized: (context: FinalizedMatchContext) => void;
}

export interface MatchResultFormState {
  homeScoreInput: string;
  guestScoreInput: string;
  temperatureInput: string;
  /** `true` until the stored match result has been inspected. */
  isCheckingResult: boolean;
  /** `true` when the match result is already recorded (read-only mode). */
  isResultAlreadyRecorded: boolean;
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
  submit: () => Promise<void>;
}

interface ResultInitializationHandlers {
  isCancelled: () => boolean;
  onRecordedResult: (match: RecordedResult<MatchLookup>) => void;
  onEditableResult: (match: MatchLookup | undefined) => void;
  onEventScores: (scores: ScoreTotals | null) => void;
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
  match: MatchLookup | undefined,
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
    homeTeamId: match?.homeTeamId,
    guestTeamId: match?.guestTeamId,
    activeTeamId,
  });
};

/**
 * Inspects the stored match: an already recorded result is reported as-is and
 * never replaced by event-based scores; otherwise scores are aggregated from
 * the tracked events.
 */
const initializeMatchResult = async (
  matchId: string,
  activeTeamId: string | null,
  handlers: ResultInitializationHandlers,
): Promise<void> => {
  const match = await db.matches.get(matchId);
  if (handlers.isCancelled()) return;

  if (hasRecordedMatchResult(match)) {
    handlers.onRecordedResult(match);
    return;
  }

  handlers.onEditableResult(match);
  const scores = await loadEventBasedScores(matchId, activeTeamId, match);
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
  const [isResultAlreadyRecorded, setIsResultAlreadyRecorded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasUserEditedScoresRef = useRef(false);
  const fallbackScoresRef = useRef<ScoreTotals>(
    toFallbackScores(homeScore, guestScore),
  );

  useEffect(() => {
    fallbackScoresRef.current = toFallbackScores(homeScore, guestScore);
  }, [homeScore, guestScore]);

  useEffect(() => {
    if (!activeMatchId) return;

    let isCancelled = false;
    hasUserEditedScoresRef.current = false;

    const applyScores = (scores: ScoreTotals) => {
      if (isCancelled || hasUserEditedScoresRef.current) return;
      setHomeScoreInput(String(scores.homeScore));
      setGuestScoreInput(String(scores.guestScore));
    };

    void initializeMatchResult(activeMatchId, activeTeamId, {
      isCancelled: () => isCancelled,
      onRecordedResult: (match) => {
        setIsResultAlreadyRecorded(true);
        setHomeScoreInput(String(match.homeScore));
        setGuestScoreInput(String(match.guestScore));
        setTemperatureInput(formatTemperatureInput(match.temperature));
        setIsCheckingResult(false);
      },
      onEditableResult: (match) => {
        const storedTemperature = formatTemperatureInput(match?.temperature);
        setTemperatureInput((current) => current || storedTemperature);
        setIsCheckingResult(false);
      },
      onEventScores: (scores) =>
        applyScores(scores ?? fallbackScoresRef.current),
    }).catch((err: unknown) => {
      console.error(
        "Failed to calculate initial match scores from events:",
        err,
      );
      if (isCancelled) return;
      setIsCheckingResult(false);
      applyScores(fallbackScoresRef.current);
    });

    return () => {
      isCancelled = true;
    };
  }, [activeMatchId, activeTeamId]);

  const parsedTemperature = parseTemperatureInput(temperatureInput);
  const isFormValid =
    isValidScoreInput(homeScoreInput) &&
    isValidScoreInput(guestScoreInput) &&
    parsedTemperature.isValid &&
    !isSubmitting &&
    !isCheckingResult;

  const editScores = (
    setter: (update: (current: string) => string) => void,
    update: (current: string) => string,
  ) => {
    hasUserEditedScoresRef.current = true;
    setter(update);
  };

  const submit = async (): Promise<void> => {
    if (!isFormValid || !activeMatchId || !activeTeamId) return;

    const matchId = activeMatchId;
    const teamId = activeTeamId;
    setIsSubmitting(true);
    setErrorMessage(null);

    const svgs = await loadFinalizationSvgs(matchId);

    try {
      await matchFinalizationService.finalizeMatch({
        matchId,
        activeTeamId: teamId,
        homeScore: Number.parseInt(homeScoreInput.trim(), 10),
        guestScore: Number.parseInt(guestScoreInput.trim(), 10),
        temperature: parsedTemperature.value,
        userId: currentUserId,
        skipResultUpdate: isResultAlreadyRecorded,
      });
      onFinalized({ matchId, teamId, ...svgs });
    } catch (err) {
      console.error("Failed to finalize match:", err);
      setErrorMessage(getFinalizationErrorMessage(err));
      setIsSubmitting(false);
    }
  };

  return {
    homeScoreInput,
    guestScoreInput,
    temperatureInput,
    isCheckingResult,
    isResultAlreadyRecorded,
    isSubmitting,
    errorMessage,
    isValidTemperature: parsedTemperature.isValid,
    isFormValid,
    areResultInputsDisabled:
      isSubmitting || isCheckingResult || isResultAlreadyRecorded,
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
    submit,
  };
};
