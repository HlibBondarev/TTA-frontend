import React, { useState } from "react";
import { useSelector } from "react-redux";
import { useMatchLifecycle } from "../hooks/useMatchLifecycle";
import { usePlayerPresence } from "../../../features/playerpresences/hooks/usePlayerPresence";
import { MatchResultModal } from "./MatchResultModal";
import type { RootState } from "../../../store";

interface MatchLifecyclePanelProps {
  onFinalizeSuccess?: () => void;
}

interface RollbackFailedPeriodStartParams {
  anchorId: string | null | undefined;
  activeMatchId: string;
  previousPeriod: number;
  effectivePeriod: number;
  revertStartPeriod: (
    anchorId?: string | null,
    restorePeriodNumber?: number,
  ) => Promise<void>;
  syncPeriodStateWithDB: (
    overrideMatchId?: string,
    overridePeriodNumber?: number,
  ) => Promise<void>;
  refreshPresenceFromDB: (overridePeriodNumber?: number) => Promise<void>;
  setPanelError: React.Dispatch<React.SetStateAction<string | null>>;
}

const rollbackFailedPeriodStart = async ({
  anchorId,
  activeMatchId,
  previousPeriod,
  effectivePeriod,
  revertStartPeriod,
  syncPeriodStateWithDB,
  refreshPresenceFromDB,
  setPanelError,
}: RollbackFailedPeriodStartParams): Promise<void> => {
  try {
    if (anchorId) {
      await revertStartPeriod(
        anchorId,
        effectivePeriod !== previousPeriod ? previousPeriod : undefined,
      );
    } else if (activeMatchId) {
      await syncPeriodStateWithDB(activeMatchId, previousPeriod);
    }
    await refreshPresenceFromDB(previousPeriod);
    setPanelError("Failed to start period. Transaction fully reverted.");
  } catch (compensationErr) {
    console.error("Compensation failed:", compensationErr);
    setPanelError("Failed to start period. Compensation incomplete.");
  }
};

export const MatchLifecyclePanel: React.FC<MatchLifecyclePanelProps> = ({
  onFinalizeSuccess,
}) => {
  const {
    periodNumber,
    isPeriodActive,
    isInsideStoppage,
    isPeriodEnded,
    canUndoEndPeriod,
    isSyncing,
    periodsCount,
    isLoadingConfig,
    configError,
    isResultModalOpen,
    setIsResultModalOpen,
    startPeriod,
    endPeriod,
    revertStartPeriod,
    revertEndPeriod,
    stopTime,
    startTime,
    syncPeriodStateWithDB,
  } = useMatchLifecycle();

  const activeMatchId = useSelector(
    (state: RootState) => state.match.activeMatchId || "",
  );

  const {
    selectedStartingIds,
    activePlayersLimit,
    requiredStartingPlayers,
    startPeriodWithRoster,
    endPeriodWithRoster,
    refreshPresenceFromDB,
  } = usePlayerPresence(activeMatchId);

  const [panelError, setPanelError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  const handleStartPeriod = async (targetPeriod?: number) => {
    if (isProcessing) return;
    setPanelError(null);

    if (activePlayersLimit <= 0) {
      setPanelError("The active players limit is not configured.");
      return;
    }
    const targetRequiredStarters =
      typeof requiredStartingPlayers === "number"
        ? requiredStartingPlayers
        : activePlayersLimit;
    if (selectedStartingIds.length !== targetRequiredStarters) {
      setPanelError(`Select exactly ${targetRequiredStarters} players.`);
      return;
    }

    const previousPeriod = periodNumber;
    const effectivePeriod = targetPeriod ?? periodNumber;
    let anchorId: string | null | undefined = null;

    try {
      setIsProcessing(true);
      anchorId = await startPeriod(targetPeriod);
      await startPeriodWithRoster(new Date().toISOString(), effectivePeriod);
    } catch (err) {
      console.error(err);
      await rollbackFailedPeriodStart({
        anchorId,
        activeMatchId,
        previousPeriod,
        effectivePeriod,
        revertStartPeriod,
        syncPeriodStateWithDB,
        refreshPresenceFromDB,
        setPanelError,
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleEndPeriod = async () => {
    if (isProcessing) return;
    setPanelError(null);
    let anchorId: string | null | undefined = null;
    try {
      setIsProcessing(true);
      const endTimestamp = new Date().toISOString();
      const endResult = await endPeriod(endTimestamp);
      anchorId = endResult?.anchorId;

      await endPeriodWithRoster(endTimestamp, periodNumber);

      if (endResult?.isFinal) {
        setIsResultModalOpen(true);
      }
    } catch (err) {
      console.error(err);
      try {
        if (anchorId) {
          await revertEndPeriod(anchorId);
        }
        await refreshPresenceFromDB(periodNumber);
        setPanelError("Failed to end period. Transaction fully reverted.");
      } catch (compensationErr) {
        console.error("Compensation failed:", compensationErr);
        setPanelError("Failed to end period. Compensation incomplete.");
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUndoEndPeriod = async () => {
    if (isProcessing) return;
    setPanelError(null);
    try {
      setIsProcessing(true);
      await revertEndPeriod();
      await refreshPresenceFromDB(periodNumber);
    } catch (err) {
      console.error("Failed to undo end period:", err);
      setPanelError("Failed to undo end period.");
    } finally {
      setIsProcessing(false);
    }
  };

  const displayError = panelError || configError;
  const isConfigDisabled =
    isLoadingConfig ||
    periodsCount === null ||
    Boolean(configError) ||
    isProcessing;
  const hasReachedMaxPeriods =
    periodsCount !== null && periodNumber >= periodsCount;
  const hasMatchStarted = periodNumber > 1 || isPeriodActive || isPeriodEnded;

  return (
    <div className="w-full bg-gray-900 text-white rounded-xl border border-gray-800 p-2">
      {displayError && (
        <div
          role="alert"
          className="mb-2 p-1 text-[10px] bg-red-900/50 text-red-200 rounded"
        >
          {displayError}
        </div>
      )}

      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-gray-300">Period</span>
        <span className="text-sm font-black text-emerald-400 min-w-4 text-center">
          {isLoadingConfig ? "..." : periodNumber}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1 mb-2">
        {!isPeriodEnded ? (
          <>
            <div className="col-span-1 flex gap-1">
              <button
                type="button"
                onClick={() => handleStartPeriod()}
                disabled={isPeriodActive || isConfigDisabled}
                className="flex-1 py-1 min-h-11 bg-emerald-700 hover:bg-emerald-600 rounded text-[10px] font-bold uppercase disabled:opacity-30"
              >
                START PERIOD
              </button>
              <button
                type="button"
                onClick={() => setIsResultModalOpen(true)}
                disabled={isConfigDisabled || !hasMatchStarted}
                className="px-2 py-1 min-h-11 bg-emerald-900 hover:bg-emerald-800 text-emerald-200 border border-emerald-700/60 rounded text-[9px] font-extrabold uppercase disabled:opacity-30"
              >
                FINALIZE
              </button>
            </div>
            <button
              type="button"
              onClick={handleEndPeriod}
              disabled={!isPeriodActive || isInsideStoppage || isConfigDisabled}
              className="py-1 min-h-11 bg-rose-700 rounded text-[10px] font-bold uppercase disabled:opacity-30"
            >
              END PERIOD
            </button>
          </>
        ) : (
          <>
            {!hasReachedMaxPeriods ? (
              <div className="col-span-1 flex gap-1">
                <button
                  type="button"
                  onClick={() => handleStartPeriod(periodNumber + 1)}
                  disabled={isConfigDisabled}
                  className="flex-1 py-1 min-h-11 bg-emerald-700 hover:bg-emerald-600 rounded text-[10px] font-bold uppercase disabled:opacity-30"
                >
                  START PERIOD {periodNumber + 1}
                </button>
                <button
                  type="button"
                  onClick={() => setIsResultModalOpen(true)}
                  disabled={isConfigDisabled || !hasMatchStarted}
                  className="px-2 py-1 min-h-11 bg-emerald-900 hover:bg-emerald-800 text-emerald-200 border border-emerald-700/60 rounded text-[9px] font-extrabold uppercase disabled:opacity-30"
                >
                  FINALIZE
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsResultModalOpen(true)}
                disabled={isConfigDisabled}
                className="py-1 min-h-11 bg-emerald-800 hover:bg-emerald-700 rounded text-[10px] font-bold uppercase disabled:opacity-30"
              >
                MATCH ENDED
              </button>
            )}

            {canUndoEndPeriod ? (
              <button
                type="button"
                onClick={handleUndoEndPeriod}
                disabled={isConfigDisabled || isSyncing}
                title={
                  isSyncing
                    ? "Unavailable while synchronization is in progress"
                    : undefined
                }
                className="py-1 min-h-11 bg-amber-700 hover:bg-amber-600 rounded text-[10px] font-bold uppercase disabled:opacity-30"
              >
                UNDO END PERIOD {periodNumber}
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="py-1 min-h-11 bg-rose-700 rounded text-[10px] font-bold uppercase opacity-30"
              >
                END PERIOD
              </button>
            )}
          </>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={startTime}
          disabled={!isPeriodActive || !isInsideStoppage || isConfigDisabled}
          className="py-1 min-h-11 bg-blue-700 rounded text-[10px] font-bold uppercase disabled:opacity-30"
        >
          Resume
        </button>
        <button
          type="button"
          onClick={stopTime}
          disabled={!isPeriodActive || isInsideStoppage || isConfigDisabled}
          className="py-1 min-h-11 bg-amber-700 rounded text-[10px] font-bold uppercase disabled:opacity-30"
        >
          Stop
        </button>
      </div>

      <MatchResultModal
        isOpen={isResultModalOpen}
        onClose={() => setIsResultModalOpen(false)}
        onSuccess={() => {
          setIsResultModalOpen(false);
          onFinalizeSuccess?.();
        }}
      />
    </div>
  );
};
