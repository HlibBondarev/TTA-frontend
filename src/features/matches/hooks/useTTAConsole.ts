import { useRef, useState } from "react";
import { useSelector, useDispatch, useStore } from "react-redux";
import { useMatchLifecycle } from "./useMatchLifecycle";
import { useGameEvents } from "./useGameEvents";
import { resetMatchState } from "../store/matchSlice";
import { resetPresenceState } from "../../playerpresences/store/presenceSlice";
import type { RootState, AppDispatch } from "../../../store";

const EMPTY_LINEUP_IDS: string[] = [];
const RECORD_EVENT_ERROR_MESSAGE = "Failed to record action into database.";
const RESUME_CLOCK_ERROR_MESSAGE = "Failed to resume the game clock.";

const resolveErrorMessage = (err: unknown, fallbackMessage: string): string =>
  err instanceof Error ? err.message : fallbackMessage;

export interface UseTTAConsoleOptions {
  onCompleteMatch?: () => void;
}

export function useTTAConsole({ onCompleteMatch }: UseTTAConsoleOptions = {}) {
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  const activeMatchId = useSelector(
    (state: RootState) => state.match.activeMatchId,
  );
  const activeLineupIds = useSelector(
    (state: RootState) => state.presence?.activeLineupIds ?? EMPTY_LINEUP_IDS,
  );
  const benchLineupIds = useSelector(
    (state: RootState) => state.presence?.benchLineupIds ?? EMPTY_LINEUP_IDS,
  );
  const {
    periodNumber,
    isPeriodActive,
    isInsideStoppage,
    stoppageStartedAt,
    startTime,
  } = useMatchLifecycle();

  const { recordGameEvent } = useGameEvents(activeMatchId || "");

  const [pendingAction, setPendingAction] = useState<{
    name: string;
    isPositive: boolean;
    eventDefinitionId: string;
  } | null>(null);
  const [pendingLocation, setPendingLocation] = useState<{
    locationX: number;
    locationY: number;
  } | null>(null);
  const [pendingShotLocation, setPendingShotLocation] = useState<{
    shotLocationX: number;
    shotLocationY: number;
  } | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [consoleError, setConsoleError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResumingClock, setIsResumingClock] = useState(false);
  const isResumingClockRef = useRef(false);

  const [prevPeriod, setPrevPeriod] = useState(periodNumber);

  if (periodNumber !== prevPeriod) {
    setPrevPeriod(periodNumber);
    setPendingAction(null);
    setPendingLocation(null);
    setPendingShotLocation(null);
    setSelectedPlayerId(null);
    setConsoleError(null);
  }

  const isRosterLoaded =
    activeLineupIds.length > 0 || benchLineupIds.length > 0;

  if (
    selectedPlayerId !== null &&
    isRosterLoaded &&
    !activeLineupIds.includes(selectedPlayerId)
  ) {
    setSelectedPlayerId(null);
  }

  // Recording stays available during a stoppage: events keep their real
  // wall-clock timestamps and the backend normalizes them to the stoppage start.
  const isRecordingEnabled = isPeriodActive;
  const isClockStopped = isPeriodActive && isInsideStoppage;

  const handleFinalizeSuccess = () => {
    dispatch(resetMatchState());
    dispatch(resetPresenceState());
    if (onCompleteMatch) {
      onCompleteMatch();
    }
  };

  const clearPendingAction = () => {
    setPendingAction(null);
    setPendingLocation(null);
    setPendingShotLocation(null);
    setConsoleError(null);
  };

  const handleLocationSelect = (x: number | null, y: number | null) => {
    if (isSubmitting) return;
    if (x === null || y === null) {
      setPendingLocation(null);
    } else {
      setPendingLocation({ locationX: x, locationY: y });
    }
  };

  const handleShotLocationSelect = (x: number | null, y: number | null) => {
    if (isSubmitting) return;
    if (x === null || y === null) {
      setPendingShotLocation(null);
    } else {
      setPendingShotLocation({ shotLocationX: x, shotLocationY: y });
    }
  };

  const handleEnter = async () => {
    if (
      pendingAction?.eventDefinitionId &&
      selectedPlayerId &&
      activeMatchId &&
      !isSubmitting
    ) {
      const presenceState = store.getState().presence;
      const latestActiveLineupIds =
        presenceState?.activeLineupIds ?? activeLineupIds;
      const latestBenchLineupIds =
        presenceState?.benchLineupIds ?? benchLineupIds;
      const isLatestRosterLoaded =
        latestActiveLineupIds.length > 0 || latestBenchLineupIds.length > 0;
      if (
        isLatestRosterLoaded &&
        !latestActiveLineupIds.includes(selectedPlayerId)
      ) {
        setSelectedPlayerId(null);
        return;
      }

      setIsSubmitting(true);
      setConsoleError(null);
      try {
        await recordGameEvent({
          selectedPlayerId,
          actionName: pendingAction.name,
          isPositive: pendingAction.isPositive,
          eventDefinitionId: pendingAction.eventDefinitionId,
          isLeadToGoal: false,
          locationX: pendingLocation?.locationX ?? null,
          locationY: pendingLocation?.locationY ?? null,
          shotLocationX: pendingShotLocation?.shotLocationX ?? null,
          shotLocationY: pendingShotLocation?.shotLocationY ?? null,
        });

        setPendingAction(null);
        setPendingLocation(null);
        setPendingShotLocation(null);
        setSelectedPlayerId(null);
      } catch (err: unknown) {
        console.error("Failed to record game event:", err);
        setConsoleError(resolveErrorMessage(err, RECORD_EVENT_ERROR_MESSAGE));
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const handleResumeClock = async (): Promise<void> => {
    if (
      typeof startTime !== "function" ||
      isResumingClockRef.current ||
      isSubmitting
    ) {
      return;
    }

    isResumingClockRef.current = true;
    setIsResumingClock(true);
    setConsoleError(null);
    try {
      await startTime();
    } catch (err: unknown) {
      console.error("Failed to resume the game clock:", err);
      setConsoleError(resolveErrorMessage(err, RESUME_CLOCK_ERROR_MESSAGE));
    } finally {
      isResumingClockRef.current = false;
      setIsResumingClock(false);
    }
  };

  const handleActionSelect = (
    name: string,
    isPositive: boolean,
    eventDefinitionId?: string,
    isShot?: boolean,
  ) => {
    setConsoleError(null);
    if (!eventDefinitionId) return;
    setPendingAction({ name, isPositive, eventDefinitionId });
    if (!isShot) {
      setPendingShotLocation(null);
    }
  };

  return {
    activeMatchId,
    periodNumber,
    isRecordingEnabled,
    isClockStopped,
    stoppageStartedAt: stoppageStartedAt ?? null,
    isResumingClock,
    pendingAction,
    pendingLocation,
    pendingShotLocation,
    selectedPlayerId,
    setSelectedPlayerId,
    consoleError,
    isSubmitting,
    handleFinalizeSuccess,
    handleEnter,
    handleResumeClock,
    handleActionSelect,
    handleLocationSelect,
    handleShotLocationSelect,
    clearPendingAction,
  };
}
