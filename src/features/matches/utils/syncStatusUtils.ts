import type { MatchSyncStatus } from "../../../services/syncService";

export interface SyncBadgeViewModel {
  /** `true` when a manual sync can upload something right now. */
  canSync: boolean;
  /** Tooltip describing what a click uploads or why it is unavailable. */
  title: string;
  /** Changes of completed periods plus queued requests, ready to sync. */
  readyCount: number;
  /** Local changes of periods that are not completed yet. */
  inProgressCount: number;
}

export const SYNC_BADGE_TITLES = {
  offline: "Offline - sync unavailable",
  syncing: "Syncing completed periods...",
  upToDate: "All changes are synced",
} as const;

export const EMPTY_MATCH_SYNC_STATUS: MatchSyncStatus = {
  readyPeriodNumbers: [],
  readyItemCount: 0,
  inProgressItemCount: 0,
  queuedItemCount: 0,
};

const pluralize = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const describePeriods = (periodNumbers: readonly number[]): string => {
  const label = periodNumbers.length === 1 ? "period" : "periods";
  return `${label} ${periodNumbers.join(", ")}`;
};

const describeReadyItems = (status: MatchSyncStatus): string => {
  const parts: string[] = [];
  if (status.readyItemCount > 0) {
    parts.push(
      `completed ${describePeriods(status.readyPeriodNumbers)} (${pluralize(
        status.readyItemCount,
        "change",
      )})`,
    );
  }
  if (status.queuedItemCount > 0) {
    parts.push(pluralize(status.queuedItemCount, "queued request"));
  }
  return parts.join(" and ");
};

const describeInProgressItems = (count: number): string =>
  `${pluralize(count, "local change")} of the current period will be ready to sync after the period ends.`;

const buildIdleTitle = (status: MatchSyncStatus, hasReady: boolean): string => {
  const inProgressNote =
    status.inProgressItemCount > 0
      ? describeInProgressItems(status.inProgressItemCount)
      : "";

  if (hasReady) {
    return `Click to sync ${describeReadyItems(status)}. ${inProgressNote}`.trim();
  }
  return inProgressNote || SYNC_BADGE_TITLES.upToDate;
};

/**
 * Derives the manual sync badge state: a sync is offered only while online,
 * idle, and when a completed period or a queued request is ready to upload.
 */
export const buildSyncBadgeViewModel = (
  status: MatchSyncStatus,
  isOnline: boolean,
  isSyncing: boolean,
): SyncBadgeViewModel => {
  const readyCount = status.readyItemCount + status.queuedItemCount;
  const hasReady = readyCount > 0;
  const inProgressCount = status.inProgressItemCount;

  if (!isOnline) {
    return {
      canSync: false,
      title: SYNC_BADGE_TITLES.offline,
      readyCount,
      inProgressCount,
    };
  }

  if (isSyncing) {
    return {
      canSync: false,
      title: SYNC_BADGE_TITLES.syncing,
      readyCount,
      inProgressCount,
    };
  }

  return {
    canSync: hasReady,
    title: buildIdleTitle(status, hasReady),
    readyCount,
    inProgressCount,
  };
};
