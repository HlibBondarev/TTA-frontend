import React from "react";
import { useSyncStatus } from "../hooks/useSyncStatus";

const BADGE_BASE_CLASS =
  "flex items-center gap-1.5 text-[11px] font-semibold select-none transition-opacity enabled:cursor-pointer enabled:hover:opacity-80 disabled:cursor-not-allowed";

/**
 * Connectivity indicator and manual sync trigger. A click uploads every
 * completed, unsynced period of the active match/team (plus queued requests);
 * local changes of a period that is still open wait until the period ends.
 */
export const SyncStatusBadge: React.FC = () => {
  const { isOnline, canSync, title, readyCount, inProgressCount, triggerSync } =
    useSyncStatus();

  return (
    <button
      type="button"
      disabled={!canSync}
      onClick={triggerSync}
      title={title}
      className={isOnline ? BADGE_BASE_CLASS : `${BADGE_BASE_CLASS} opacity-60`}
    >
      <span
        className={`inline-block w-2 h-2 rounded-full ${
          isOnline ? "bg-emerald-500 animate-pulse" : "bg-rose-500"
        }`}
      />
      <span className={isOnline ? "text-emerald-400" : "text-rose-400"}>
        {isOnline ? "Online" : "Offline"}
      </span>
      {readyCount > 0 && (
        <span className="ml-1 px-1.5 py-0.2 text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-full">
          {readyCount} to sync
        </span>
      )}
      {inProgressCount > 0 && (
        <span className="px-1.5 py-0.2 text-[10px] bg-slate-500/20 text-slate-300 border border-slate-500/30 rounded-full">
          {inProgressCount} in period
        </span>
      )}
    </button>
  );
};
