import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { useSelector } from "react-redux";
import {
  getMatchSyncStatus,
  syncCompletedMatchPeriods,
  type MatchSyncStatus,
} from "../../../services/syncService";
import type { MatchState } from "../store/matchSlice";
import {
  buildSyncBadgeViewModel,
  EMPTY_MATCH_SYNC_STATUS,
  type SyncBadgeViewModel,
} from "../utils/syncStatusUtils";

export interface UseSyncStatusResult extends SyncBadgeViewModel {
  isOnline: boolean;
  isSyncing: boolean;
  /** Uploads completed periods (and queued requests) when `canSync` is set. */
  triggerSync: () => void;
}

type MatchRootState = { match: MatchState };

/**
 * Tracks connectivity and the local sync state of the active match/team, and
 * exposes the manual completed-period sync trigger. Nothing is synced
 * automatically: uploads only start from `triggerSync`.
 */
export const useSyncStatus = (): UseSyncStatusResult => {
  const activeMatchId = useSelector(
    (state: MatchRootState) => state.match?.activeMatchId ?? null,
  );
  const activeTeamId = useSelector(
    (state: MatchRootState) => state.match?.activeTeamId ?? null,
  );

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const [status, setStatus] = useState<MatchSyncStatus>(
    EMPTY_MATCH_SYNC_STATUS,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    const subscription = liveQuery(() =>
      getMatchSyncStatus(activeMatchId, activeTeamId),
    ).subscribe({
      next: (nextStatus) => setStatus(nextStatus ?? EMPTY_MATCH_SYNC_STATUS),
      error: (err) => console.error("Failed to query local sync status:", err),
    });

    return () => subscription.unsubscribe();
  }, [activeMatchId, activeTeamId]);

  const viewModel = buildSyncBadgeViewModel(status, isOnline, isSyncing);

  const triggerSync = () => {
    if (!viewModel.canSync) return;

    setIsSyncing(true);
    syncCompletedMatchPeriods(activeMatchId, activeTeamId)
      .catch((syncErr: unknown) => {
        console.error("Manual background sync failed:", syncErr);
      })
      .finally(() => setIsSyncing(false));
  };

  return { ...viewModel, isOnline, isSyncing, triggerSync };
};
