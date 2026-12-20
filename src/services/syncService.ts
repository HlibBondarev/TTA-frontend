import type { Table } from "dexie";
import { apiClient } from "../api/client";
import {
  db,
  type GameEvent,
  type PlayerPresence,
  type TimeAnchor,
} from "../db/ttaDatabase";
import {
  UNRECOVERABLE_STATUS_CODES,
  extractErrorStatus,
} from "../utils/syncErrorUtils";
import { resolveCompletedPeriods } from "../utils/periodStateUtils";
import { matchLockService } from "./matchLockService";

/** The queue flush in flight, if any. Only one flush runs at a time. */
let activeSyncRun: Promise<number> | null = null;

/** The manual completed-period sync in flight, if any. */
let activeCompletedPeriodSync: Promise<CompletedPeriodSyncResult> | null = null;

const syncInProgressListeners = new Set<() => void>();
let lastNotifiedSyncInProgress = false;

/**
 * `true` while a queue flush or a manual completed-period sync is in flight.
 * Usable as a `useSyncExternalStore` snapshot.
 */
export const isSyncInProgress = (): boolean =>
  Boolean(activeSyncRun || activeCompletedPeriodSync);

/**
 * Subscribes to idle/active transitions of {@link isSyncInProgress}; returns
 * the unsubscribe function, as `useSyncExternalStore` expects.
 */
export const subscribeSyncInProgress = (listener: () => void): (() => void) => {
  syncInProgressListeners.add(listener);
  return () => {
    syncInProgressListeners.delete(listener);
  };
};

/** Notifies listeners only when the combined state switches idle <-> active. */
const notifySyncInProgressChange = (): void => {
  const inProgress = isSyncInProgress();
  if (inProgress === lastNotifiedSyncInProgress) return;
  lastNotifiedSyncInProgress = inProgress;
  syncInProgressListeners.forEach((listener) => listener());
};

const setActiveSyncRun = (run: Promise<number> | null): void => {
  activeSyncRun = run;
  notifySyncInProgressChange();
};

const setActiveCompletedPeriodSync = (
  run: Promise<CompletedPeriodSyncResult> | null,
): void => {
  activeCompletedPeriodSync = run;
  notifySyncInProgressChange();
};

/**
 * Status codes that are kept queued instead of purged when the flush opts in
 * to aborting or the item's match is being finalized.
 */
const CONFLICT_OR_FORBIDDEN_STATUS_CODES = new Set([403, 409]);

const MATCH_ENDPOINT_PATTERN = /^\/Matches\/([^/?]+)/;

export interface ProcessSyncQueueOptions {
  /**
   * When enabled, a `403 Forbidden` or `409 Conflict` response keeps the
   * rejected queue item and its local entities unsynced and rethrows the error,
   * so callers such as match finalization can abort. Defaults to `false`, which
   * keeps the background behavior of purging unrecoverable batches.
   */
  abortOnConflictOrForbidden?: boolean;
}

/**
 * Error thrown when an opt-in queue flush is aborted by a resolved
 * `403` or `409` response.
 */
export class SyncQueueAbortError extends Error {
  readonly status: number;

  constructor(endpoint: string, status: number) {
    super(
      `Sync aborted: server rejected ${endpoint} with status ${status}. The queue item was kept for retry.`,
    );
    this.name = "SyncQueueAbortError";
    this.status = status;
  }
}

const isEndpointMatchLockedForFinalization = (endpoint: string): boolean => {
  const matchId = MATCH_ENDPOINT_PATTERN.exec(endpoint)?.[1];
  return matchId !== undefined && matchLockService.isMatchLocked(matchId);
};

/**
 * A `403`/`409` must stay queued when the caller opted in to aborting, or when
 * the item's match is locked for finalization. In the second case, a
 * concurrent background flush must not purge an item that finalization still
 * has to observe.
 */
const shouldRetainRejectedBatch = (
  status: number | undefined,
  endpoint: string,
  options?: ProcessSyncQueueOptions,
): status is number =>
  status !== undefined &&
  CONFLICT_OR_FORBIDDEN_STATUS_CODES.has(status) &&
  (options?.abortOnConflictOrForbidden === true ||
    isEndpointMatchLockedForFinalization(endpoint));

/**
 * Thrown when finalization locks the match while a `403`/`409` purge for it is
 * still in progress. Inside a Dexie `rw` transaction, throwing rolls back the
 * purge, so the rejected item stays queued for finalization to observe.
 */
class PurgeAbortedForFinalizationError extends Error {
  constructor(endpoint: string) {
    super(
      `Sync purge aborted for endpoint ${endpoint} because its match is being finalized.`,
    );
    this.name = "PurgeAbortedForFinalizationError";
  }
}

const assertPurgeNotSupersededByFinalization = (
  status: number | undefined,
  endpoint: string,
): void => {
  if (shouldRetainRejectedBatch(status, endpoint)) {
    throw new PurgeAbortedForFinalizationError(endpoint);
  }
};

/**
 * Keeps a rejected batch queued with its entities unsynced. Opt-in callers get
 * the error rethrown; other flushes stop so finalization can retry the item.
 */
const retainRejectedBatch = (
  error: unknown,
  endpoint: string,
  options?: ProcessSyncQueueOptions,
): BatchResult => {
  if (options?.abortOnConflictOrForbidden === true) {
    throw error;
  }
  console.warn(
    `Sync rejected for endpoint ${endpoint} while its match is being finalized. Keeping the batch queued.`,
  );
  return { syncedCount: 0, shouldContinue: false };
};

export interface MatchSyncBatchResponse {
  syncedEventIds?: string[];
  syncedAnchorIds?: string[];
  syncedPresenceIds?: string[];
}

export interface SyncMatchBatchOptions {
  /**
   * When enabled, only unsynced entities of completed periods are uploaded: a
   * period is completed when its team-scoped anchors evaluate to
   * `isPeriodEnded === true` and every presence of that period is closed.
   * Requires `teamId`. Defaults to `false`, which uploads every unsynced
   * entity of the match (used by finalization after auto-closing).
   */
  completedPeriodsOnly?: boolean;
}

/** Local sync state of one match/team, used by the manual sync trigger. */
export interface MatchSyncStatus {
  /** Completed periods that still hold unsynced tracking data, ascending. */
  readyPeriodNumbers: number[];
  /** Unsynced tracking entities that belong to completed periods. */
  readyItemCount: number;
  /** Unsynced tracking entities of periods that are not completed yet. */
  inProgressItemCount: number;
  /** Queued requests (offline uncatch or legacy items) targeting the match. */
  queuedItemCount: number;
}

export interface CompletedPeriodSyncResult {
  /** Number of `syncQueue` items drained by this run. */
  processedQueueItems: number;
  /** Completed periods uploaded via `sync-batch`; empty when none was sent. */
  uploadedPeriodNumbers: number[];
}

interface SyncQueueItem {
  id?: number;
  actionType: string;
  endpoint: string;
  payload: string;
}

interface PresenceItemPayload {
  id: string;
  matchLineupId: string;
}

interface MatchTeamData {
  trackedTeamId?: string;
  selectedTeamId?: string;
  homeTeamId?: string;
  guestTeamId?: string;
}

interface SyncCacheContext {
  lineupTeamCache?: Map<string, string | null>;
  matchRecordCache?: Map<string, MatchTeamData | null>;
}

/** Every local tracking row of one match (anchors optionally team-scoped). */
interface MatchTrackingSnapshot {
  events: GameEvent[];
  anchors: TimeAnchor[];
  presences: PlayerPresence[];
}

const MATCH_TEAM_ENDPOINT_REGEX = /\/Matches\/([^/]+)\/teams\/([^/]+)/;
const ANCHORS_ENDPOINT_SUFFIX = "/anchors";
const UNRESOLVED_TEAM_RESULT = "UNRESOLVED";
const NO_LINEUP_TEAM_RESULT = "NO_LINEUP";
const NO_ANCHOR_TEAM_RESULT = "NO_ANCHOR_TEAM";

const isUnsynced = (entity: { isSynced: number }): boolean =>
  entity.isSynced === 0;

const isMatchQueueEndpoint = (
  endpoint: string | undefined,
  matchId: string,
): boolean =>
  typeof endpoint === "string" &&
  (endpoint === `/Matches/${matchId}` ||
    endpoint.startsWith(`/Matches/${matchId}/`));

const loadMatchAnchors = async (
  normalizedMatchId: string,
  teamId?: string,
): Promise<TimeAnchor[]> => {
  const normalizedTeamId = teamId?.trim();
  const collection = normalizedTeamId
    ? db.timeanchors
        .where("[matchId+teamId]")
        .equals([normalizedMatchId, normalizedTeamId])
    : db.timeanchors.where("matchId").equals(normalizedMatchId);
  return collection.toArray();
};

const loadMatchTrackingSnapshot = async (
  normalizedMatchId: string,
  teamId?: string,
): Promise<MatchTrackingSnapshot> => {
  const lineups = await db.matchlineups
    .where("matchId")
    .equals(normalizedMatchId)
    .toArray();
  const lineupIds = new Set<string>(lineups.map((l) => l.id));

  const [events, anchors, presences] = await Promise.all([
    db.gameevents.filter((e) => lineupIds.has(e.matchLineupId)).toArray(),
    loadMatchAnchors(normalizedMatchId, teamId),
    db.playerpresences.filter((p) => lineupIds.has(p.matchLineupId)).toArray(),
  ]);

  return { events, anchors, presences };
};

/**
 * Keeps the unsynced rows of a snapshot, optionally restricted to the given
 * periods.
 */
const selectUnsyncedEntities = (
  snapshot: MatchTrackingSnapshot,
  periods?: ReadonlySet<number>,
): MatchTrackingSnapshot => {
  const isSelected = (entity: { isSynced: number; periodNumber: number }) =>
    isUnsynced(entity) && (!periods || periods.has(entity.periodNumber));

  return {
    events: snapshot.events.filter(isSelected),
    anchors: snapshot.anchors.filter(isSelected),
    presences: snapshot.presences.filter(isSelected),
  };
};

const countSnapshotEntities = (snapshot: MatchTrackingSnapshot): number =>
  snapshot.events.length + snapshot.anchors.length + snapshot.presences.length;

const collectSnapshotPeriods = (snapshot: MatchTrackingSnapshot): number[] => {
  const periods = new Set<number>([
    ...snapshot.events.map((e) => e.periodNumber),
    ...snapshot.anchors.map((a) => a.periodNumber),
    ...snapshot.presences.map((p) => p.periodNumber),
  ]);
  return Array.from(periods).sort((a, b) => a - b);
};

const resolveBatchEntities = async (
  normalizedMatchId: string,
  teamId: string | undefined,
  options?: SyncMatchBatchOptions,
): Promise<MatchTrackingSnapshot> => {
  const snapshot = await loadMatchTrackingSnapshot(normalizedMatchId, teamId);
  if (!options?.completedPeriodsOnly) {
    return selectUnsyncedEntities(snapshot);
  }
  const completedPeriods = resolveCompletedPeriods(
    snapshot.anchors,
    snapshot.presences,
  );
  return selectUnsyncedEntities(snapshot, completedPeriods);
};

const formatBatchPayload = ({
  events,
  anchors,
  presences,
}: MatchTrackingSnapshot) => {
  return {
    events: events.map((e) => ({
      id: e.id,
      matchLineupId: e.matchLineupId,
      eventDefinitionId: e.eventDefinitionId,
      periodNumber: e.periodNumber,
      eventTimestamp: e.eventTimestamp
        ? new Date(e.eventTimestamp).toISOString()
        : e.eventTimestamp,
      isLeadToGoal: e.isLeadToGoal,
      locationX: e.locationX ?? null,
      locationY: e.locationY ?? null,
      shotLocationX: e.shotLocationX ?? null,
      shotLocationY: e.shotLocationY ?? null,
    })),
    anchors: anchors.map((a) => ({
      id: a.id,
      teamId: a.teamId,
      periodNumber: a.periodNumber,
      type: a.type,
      timestamp: a.timestamp
        ? new Date(a.timestamp).toISOString()
        : a.timestamp,
    })),
    presences: presences.map((p) => ({
      id: p.id,
      matchLineupId: p.matchLineupId,
      periodNumber: p.periodNumber,
      ...(p.timeIn ? { timeIn: new Date(p.timeIn).toISOString() } : {}),
      ...(p.timeOut ? { timeOut: new Date(p.timeOut).toISOString() } : {}),
    })),
  };
};

const extractBatchError = (err: unknown): Error | null => {
  if (
    extractErrorStatus(err) !== 400 ||
    typeof err !== "object" ||
    err === null
  ) {
    return null;
  }

  const errObj = err as {
    problemDetails?: { errors?: Record<string, string[] | string> };
    data?: { errors?: Record<string, string[] | string> };
  };

  const apiData = errObj.problemDetails ?? errObj.data;
  if (!apiData?.errors || typeof apiData.errors !== "object") return null;

  const messages = Object.values(apiData.errors)
    .flatMap((val) => (Array.isArray(val) ? val : [val]))
    .filter(Boolean);

  if (messages.length === 0) return null;

  const validationError = new Error(messages.join("; "));
  (validationError as unknown as Record<string, unknown>).status = 400;
  (validationError as unknown as Record<string, unknown>).data = apiData;
  (validationError as unknown as Record<string, unknown>).problemDetails =
    apiData;
  return validationError;
};

const postSyncBatch = async (
  normalizedMatchId: string,
  requestPayload: unknown,
): Promise<MatchSyncBatchResponse> => {
  try {
    const res = await apiClient.post<MatchSyncBatchResponse>(
      `/Matches/${normalizedMatchId}/sync-batch`,
      requestPayload,
    );
    return typeof res === "object" && res !== null && "data" in res
      ? (res.data as MatchSyncBatchResponse)
      : res;
  } catch (err) {
    const validationError = extractBatchError(err);
    if (validationError) throw validationError;
    throw err;
  }
};

const extractPresenceIds = (payload: unknown): string[] => {
  if (typeof payload !== "object" || payload === null) return [];

  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.presenceItems)) {
    return (obj.presenceItems as PresenceItemPayload[])
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string");
  }

  if (typeof obj.incomingPresenceId === "string") {
    return [obj.incomingPresenceId];
  }

  const items = Array.isArray(payload) ? payload : [payload];
  const ids: string[] = [];
  for (const item of items) {
    if (
      typeof item === "object" &&
      item !== null &&
      "id" in item &&
      typeof (item as { id?: string }).id === "string"
    ) {
      ids.push((item as { id: string }).id);
    }
  }
  return ids;
};

const timestampsEqual = (a?: string | null, b?: string | null): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  const parsedA = Date.parse(a);
  const parsedB = Date.parse(b);
  return (
    !Number.isNaN(parsedA) && !Number.isNaN(parsedB) && parsedA === parsedB
  );
};

interface SyncableRow {
  id: string;
  isSynced: number;
}

/** Event fields sent by `sync-batch`; a change to any of them needs a re-upload. */
const UPLOADED_EVENT_FIELDS: readonly (keyof GameEvent)[] = [
  "matchLineupId",
  "eventDefinitionId",
  "periodNumber",
  "eventTimestamp",
  "isLeadToGoal",
  "locationX",
  "locationY",
  "shotLocationX",
  "shotLocationY",
];

/** Anchor fields sent by `sync-batch`. */
const UPLOADED_ANCHOR_FIELDS: readonly (keyof TimeAnchor)[] = [
  "teamId",
  "periodNumber",
  "type",
  "timestamp",
];

/** Presence fields sent by `sync-batch` (a reopened presence has a new `timeOut`). */
const UPLOADED_PRESENCE_FIELDS: readonly (keyof PlayerPresence)[] = [
  "matchLineupId",
  "periodNumber",
  "timeIn",
  "timeOut",
];

/**
 * `true` when the stored row still holds the uploaded values. Missing optional
 * values (`undefined`) and `null` are treated as equal.
 */
const hasSameUploadedValues = <T>(
  stored: T,
  uploaded: T,
  fields: readonly (keyof T)[],
): boolean =>
  fields.every((field) => (stored[field] ?? null) === (uploaded[field] ?? null));

/**
 * Marks the confirmed rows synced, except rows changed locally while the
 * request was in flight: they keep `isSynced: 0` for the next upload.
 */
const markConfirmedRowsSynced = async <T extends SyncableRow>(
  table: Table<T, string>,
  confirmedIds: string[],
  uploadedRows: readonly T[],
  fields: readonly (keyof T)[],
): Promise<void> => {
  if (confirmedIds.length === 0) return;

  const uploadedById = new Map(uploadedRows.map((row) => [row.id, row]));
  await table
    .where("id")
    .anyOf(confirmedIds)
    .filter((stored) => {
      const uploaded = uploadedById.get(stored.id);
      return (
        uploaded !== undefined && hasSameUploadedValues(stored, uploaded, fields)
      );
    })
    .modify((row) => {
      row.isSynced = 1;
    });
};

/**
 * Atomically marks the entities confirmed by `sync-batch` as synced when they
 * still match the uploaded snapshot.
 */
const markBatchEntitiesSynced = async (
  batchData: MatchSyncBatchResponse,
  uploaded: MatchTrackingSnapshot,
): Promise<void> => {
  await db.transaction(
    "rw",
    [db.gameevents, db.timeanchors, db.playerpresences],
    async () => {
      await markConfirmedRowsSynced(
        db.gameevents,
        batchData?.syncedEventIds ?? [],
        uploaded.events,
        UPLOADED_EVENT_FIELDS,
      );
      await markConfirmedRowsSynced(
        db.timeanchors,
        batchData?.syncedAnchorIds ?? [],
        uploaded.anchors,
        UPLOADED_ANCHOR_FIELDS,
      );
      await markConfirmedRowsSynced(
        db.playerpresences,
        batchData?.syncedPresenceIds ?? [],
        uploaded.presences,
        UPLOADED_PRESENCE_FIELDS,
      );
    },
  );
};

interface BatchUploadOutcome {
  batchData: MatchSyncBatchResponse;
  uploaded: MatchTrackingSnapshot;
}

/**
 * Resolves the entities in scope, posts them via `sync-batch` and atomically
 * marks the confirmed IDs as synced. Sends nothing when no entity is pending.
 */
const uploadMatchBatch = async (
  normalizedMatchId: string,
  teamId: string | undefined,
  options?: SyncMatchBatchOptions,
): Promise<BatchUploadOutcome> => {
  const uploaded = await resolveBatchEntities(
    normalizedMatchId,
    teamId,
    options,
  );
  if (countSnapshotEntities(uploaded) === 0) {
    return {
      batchData: {
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: [],
      },
      uploaded,
    };
  }

  const batchData = await postSyncBatch(
    normalizedMatchId,
    formatBatchPayload(uploaded),
  );
  await markBatchEntitiesSynced(batchData, uploaded);
  return { batchData, uploaded };
};

/**
 * Uploads unsynced events, anchors, and presence intervals of a match in a
 * single `POST /Matches/{matchId}/sync-batch` request, then atomically marks
 * the returned IDs as synced. When `teamId` is provided, only time anchors of
 * that team are included. With `completedPeriodsOnly`, only completed periods
 * are uploaded (see {@link SyncMatchBatchOptions}). No request is sent when
 * nothing is pending.
 */
export const syncMatchBatch = async (
  matchId: string,
  teamId?: string,
  options?: SyncMatchBatchOptions,
): Promise<MatchSyncBatchResponse> => {
  if (!matchId?.trim()) {
    throw new Error("Match ID is required for batch synchronization.");
  }
  if (options?.completedPeriodsOnly && !teamId?.trim()) {
    throw new Error(
      "Team ID is required for completed-period batch synchronization.",
    );
  }

  const { batchData } = await uploadMatchBatch(matchId.trim(), teamId, options);
  return batchData;
};

/**
 * Counts the unsynced tracking rows of a match/team in every period.
 * Finalization uses it to detect a partial `sync-batch` acknowledgment.
 */
export const countUnsyncedMatchTrackingEntities = async (
  matchId: string,
  teamId: string,
): Promise<number> => {
  const snapshot = await loadMatchTrackingSnapshot(
    matchId.trim(),
    teamId.trim(),
  );
  return countSnapshotEntities(selectUnsyncedEntities(snapshot));
};

const countQueuedItems = async (
  normalizedMatchId?: string,
): Promise<number> => {
  if (!db?.syncQueue) return 0;
  if (!normalizedMatchId) {
    return db.syncQueue.count();
  }
  return db.syncQueue
    .filter((item) => isMatchQueueEndpoint(item.endpoint, normalizedMatchId))
    .count();
};

/**
 * Reads the local sync state of a match/team: unsynced tracking data of
 * completed periods (ready for manual sync), unsynced data of periods still in
 * progress, and queued requests. Without a match, only the whole queue is
 * counted. Safe to run inside a Dexie `liveQuery`.
 */
export const getMatchSyncStatus = async (
  matchId?: string | null,
  teamId?: string | null,
): Promise<MatchSyncStatus> => {
  const normalizedMatchId = matchId?.trim() || undefined;
  const normalizedTeamId = teamId?.trim();
  const queuedItemCount = await countQueuedItems(normalizedMatchId);

  if (!normalizedMatchId || !normalizedTeamId) {
    return {
      readyPeriodNumbers: [],
      readyItemCount: 0,
      inProgressItemCount: 0,
      queuedItemCount,
    };
  }

  const snapshot = await loadMatchTrackingSnapshot(
    normalizedMatchId,
    normalizedTeamId,
  );
  const completedPeriods = resolveCompletedPeriods(
    snapshot.anchors,
    snapshot.presences,
  );
  const unsynced = selectUnsyncedEntities(snapshot);
  const ready = selectUnsyncedEntities(snapshot, completedPeriods);
  const readyItemCount = countSnapshotEntities(ready);

  return {
    readyPeriodNumbers: collectSnapshotPeriods(ready),
    readyItemCount,
    inProgressItemCount: countSnapshotEntities(unsynced) - readyItemCount,
    queuedItemCount,
  };
};

const extractPresenceLineupIds = (
  presencePayload: Record<string, unknown>,
): string[] => {
  if (Array.isArray(presencePayload.playerLineupIds)) {
    return presencePayload.playerLineupIds as string[];
  }
  const result: string[] = [];
  const playerOut = presencePayload.playerOutLineupId;
  if (typeof playerOut === "string") {
    result.push(playerOut);
  }
  const playerIn = presencePayload.playerInLineupId;
  if (typeof playerIn === "string") {
    result.push(playerIn);
  }
  return result;
};

const extractEntityIds = (
  segment: "events" | "anchors",
  endpoint: string,
  payload: unknown,
): string[] => {
  const ids = new Set<string>();
  const items = Array.isArray(payload) ? payload : [payload];
  for (const item of items) {
    if (
      typeof item === "object" &&
      item !== null &&
      "id" in item &&
      typeof (item as { id?: string }).id === "string"
    ) {
      ids.add((item as { id: string }).id);
    }
  }

  const match = new RegExp(`/${segment}/([^/]+)`).exec(endpoint);
  if (match?.[1] && match[1] !== "batch" && !match[1].startsWith("?")) {
    ids.add(match[1]);
  }

  return Array.from(ids);
};

const extractEventIds = (endpoint: string, payload: unknown): string[] =>
  extractEntityIds("events", endpoint, payload);

const extractAnchorIds = (endpoint: string, payload: unknown): string[] =>
  extractEntityIds("anchors", endpoint, payload);

const shouldSyncNonInitializePresence = (
  presence: PlayerPresence,
  explicitPresenceIds: Set<string>,
  affectedLineupIds: Set<string>,
  targetTimeOut?: string,
): boolean => {
  if (explicitPresenceIds.has(presence.id)) {
    return true;
  }
  if (
    !affectedLineupIds.has(presence.matchLineupId) ||
    presence.timeIn === null
  ) {
    return false;
  }
  if (targetTimeOut !== undefined) {
    return (
      presence.timeOut !== null &&
      timestampsEqual(presence.timeOut, targetTimeOut)
    );
  }
  return presence.timeOut !== null;
};

/**
 * A legacy `presence/initialize` acknowledgment covers only the opening of a
 * presence. A presence closed locally since then (End Period or finalization
 * auto-close) stays unsynced, so `sync-batch` still uploads its `timeOut`.
 */
const shouldSyncInitializedPresence = (
  presence: PlayerPresence,
  explicitPresenceIds: Set<string>,
  targetStatus: number,
): boolean =>
  explicitPresenceIds.has(presence.id) &&
  (targetStatus !== 1 || presence.timeOut === null);

const syncPresences = async (
  payload: unknown,
  targetStatus: number = 1,
): Promise<void> => {
  const presencePayload = (payload ?? {}) as Record<string, unknown>;
  if (
    typeof presencePayload.periodNumber !== "number" ||
    !db?.playerpresences
  ) {
    return;
  }

  const explicitPresenceIds = new Set<string>(
    extractPresenceIds(presencePayload),
  );

  if (Array.isArray(presencePayload.presenceItems)) {
    await db.playerpresences
      .where("periodNumber")
      .equals(presencePayload.periodNumber)
      .filter((p) =>
        shouldSyncInitializedPresence(p, explicitPresenceIds, targetStatus),
      )
      .modify({ isSynced: targetStatus });
    return;
  }

  const affectedLineupIds = new Set<string>(
    extractPresenceLineupIds(presencePayload),
  );
  const targetTimeOut =
    typeof presencePayload.timeOut === "string" &&
    presencePayload.timeOut.trim().length > 0
      ? presencePayload.timeOut
      : undefined;

  await db.playerpresences
    .where("periodNumber")
    .equals(presencePayload.periodNumber)
    .filter((p) =>
      shouldSyncNonInitializePresence(
        p,
        explicitPresenceIds,
        affectedLineupIds,
        targetTimeOut,
      ),
    )
    .modify({ isSynced: targetStatus });
};

const syncEvents = async (
  endpoint: string,
  payload: unknown,
  targetStatus: number = 1,
): Promise<void> => {
  if (!db?.gameevents) return;

  const eventIds = extractEventIds(endpoint, payload);

  if (eventIds.length > 0) {
    await db.gameevents
      .where("id")
      .anyOf(eventIds)
      .modify({ isSynced: targetStatus });
  }
};

const syncAnchors = async (
  endpoint: string,
  payload: unknown,
  targetStatus: number = 1,
): Promise<void> => {
  if (!db?.timeanchors) return;

  const anchorIds = extractAnchorIds(endpoint, payload);

  if (anchorIds.length > 0) {
    await db.timeanchors
      .where("id")
      .anyOf(anchorIds)
      .modify({ isSynced: targetStatus });
  }
};

/**
 * Updates local IndexedDB entities (playerpresences, gameevents, timeanchors) to targetStatus upon sync finalization or purge.
 */
export const markEntitiesSynced = async (
  endpoint: string,
  payload: unknown,
  targetStatus: number = 1,
): Promise<void> => {
  if (!endpoint || payload === null || payload === undefined) return;

  if (endpoint.includes("/presence") || endpoint.includes("/substitutions")) {
    await syncPresences(payload, targetStatus);
  } else if (endpoint.includes("/events")) {
    await syncEvents(endpoint, payload, targetStatus);
  } else if (endpoint.includes(ANCHORS_ENDPOINT_SUFFIX)) {
    await syncAnchors(endpoint, payload, targetStatus);
  }
};

export const markPresencesSynced = markEntitiesSynced;

const isBatchableEndpoint = (actionType: string, endpoint: string): boolean => {
  if (actionType !== "POST") return false;
  return (
    endpoint.endsWith("/events") || endpoint.endsWith(ANCHORS_ENDPOINT_SUFFIX)
  );
};

const parsePayload = (payloadStr: string): unknown => {
  try {
    return JSON.parse(payloadStr);
  } catch {
    return null;
  }
};

const resolveEventTeamId = async (
  event: Record<string, unknown>,
  lineupTeamCache?: Map<string, string | null>,
): Promise<string> => {
  const lineupId = event?.matchLineupId;
  if (typeof lineupId === "string" && db?.matchlineups && db?.playerrosters) {
    if (lineupTeamCache?.has(lineupId)) {
      const cached = lineupTeamCache.get(lineupId);
      return cached ?? UNRESOLVED_TEAM_RESULT;
    }

    const lineup = await db.matchlineups.get(lineupId);
    if (lineup?.playerRosterId) {
      const roster = await db.playerrosters.get(lineup.playerRosterId);
      if (roster?.teamId) {
        lineupTeamCache?.set(lineupId, roster.teamId);
        return roster.teamId;
      }
    }
    lineupTeamCache?.set(lineupId, null);
    return UNRESOLVED_TEAM_RESULT;
  }

  if ("matchLineupId" in event && event.matchLineupId !== undefined) {
    return UNRESOLVED_TEAM_RESULT;
  }

  return NO_LINEUP_TEAM_RESULT;
};

const resolveSingleEventTeamId = async (
  item: unknown,
  lineupTeamCache?: Map<string, string | null>,
): Promise<string> => {
  if (typeof item !== "object" || item === null) {
    return UNRESOLVED_TEAM_RESULT;
  }
  return resolveEventTeamId(item as Record<string, unknown>, lineupTeamCache);
};

const resolveBatchTeamId = async (
  payload: unknown,
  lineupTeamCache?: Map<string, string | null>,
): Promise<string> => {
  const eventsList = Array.isArray(payload) ? payload : [payload];
  if (eventsList.length === 0) return NO_LINEUP_TEAM_RESULT;

  let commonTeamId: string | null = null;

  for (const item of eventsList) {
    const result = await resolveSingleEventTeamId(item, lineupTeamCache);
    if (result === UNRESOLVED_TEAM_RESULT) return UNRESOLVED_TEAM_RESULT;
    if (result === NO_LINEUP_TEAM_RESULT) continue;

    if (commonTeamId === null) {
      commonTeamId = result;
    } else if (commonTeamId !== result) {
      return UNRESOLVED_TEAM_RESULT;
    }
  }

  return commonTeamId ?? NO_LINEUP_TEAM_RESULT;
};

const extractAnchorTeamId = (item: unknown): string | undefined => {
  if (typeof item !== "object" || item === null) return undefined;
  const { teamId } = item as { teamId?: unknown };
  return typeof teamId === "string" && teamId.trim()
    ? teamId.trim()
    : undefined;
};

/**
 * Resolves the single team key shared by every anchor in a queued payload.
 * Returns `UNRESOLVED` when the payload mixes anchors of different teams.
 */
export const resolveAnchorBatchTeamKey = (payload: unknown): string => {
  const anchors = Array.isArray(payload) ? payload : [payload];
  const teamKeys = new Set(
    anchors.map((item) => extractAnchorTeamId(item) ?? NO_ANCHOR_TEAM_RESULT),
  );
  if (teamKeys.size !== 1) return UNRESOLVED_TEAM_RESULT;
  const [teamKey] = teamKeys;
  return teamKey;
};

/**
 * Resolves the team grouping key used to keep batched queue items scoped to one team.
 * Returns `null` when the endpoint does not require team-scoped batching.
 */
const resolveTeamResultForEndpoint = async (
  endpoint: string,
  payload: unknown,
  cache?: Map<string, string | null>,
): Promise<string | null> => {
  if (endpoint.endsWith(ANCHORS_ENDPOINT_SUFFIX)) {
    return resolveAnchorBatchTeamKey(payload);
  }
  if (!endpoint.includes("/teams/")) return null;
  try {
    return await resolveBatchTeamId(payload, cache);
  } catch {
    return UNRESOLVED_TEAM_RESULT;
  }
};

const areTeamResultsCompatible = (
  currentTeamResult: string,
  nextTeamResult: string | null,
): boolean =>
  currentTeamResult !== UNRESOLVED_TEAM_RESULT &&
  nextTeamResult !== UNRESOLVED_TEAM_RESULT &&
  currentTeamResult === nextTeamResult;

const isNextItemCompatible = async (
  currentItem: SyncQueueItem,
  currentTeamResult: string | null,
  nextItem: SyncQueueItem,
  lineupTeamCache?: Map<string, string | null>,
): Promise<{ compatible: boolean; payload: unknown }> => {
  if (
    nextItem.actionType !== currentItem.actionType ||
    nextItem.endpoint !== currentItem.endpoint
  ) {
    return { compatible: false, payload: null };
  }

  const nextPayload = parsePayload(nextItem.payload);
  if (nextPayload === null) {
    return { compatible: false, payload: null };
  }

  if (currentTeamResult !== null) {
    const nextTeamResult = await resolveTeamResultForEndpoint(
      currentItem.endpoint,
      nextPayload,
      lineupTeamCache,
    );
    if (!areTeamResultsCompatible(currentTeamResult, nextTeamResult)) {
      return { compatible: false, payload: null };
    }
  }

  return { compatible: true, payload: nextPayload };
};

/**
 * Aggregates consecutive batchable POST queue items targeting the same endpoint and resolving to the same team.
 */
const collectBatch = async (
  pendingItems: SyncQueueItem[],
  startIndex: number,
  currentItem: SyncQueueItem,
  currentPayload: unknown,
  lineupTeamCache?: Map<string, string | null>,
): Promise<{ batchItems: SyncQueueItem[]; effectivePayload: unknown }> => {
  if (!isBatchableEndpoint(currentItem.actionType, currentItem.endpoint)) {
    return { batchItems: [currentItem], effectivePayload: currentPayload };
  }

  const currentTeamResult = await resolveTeamResultForEndpoint(
    currentItem.endpoint,
    currentPayload,
    lineupTeamCache,
  );

  const aggregatedArray: unknown[] = Array.isArray(currentPayload)
    ? [...currentPayload]
    : [currentPayload];
  const batchItems = [currentItem];

  for (let j = startIndex + 1; j < pendingItems.length; j++) {
    const nextItem = pendingItems[j];
    const { compatible, payload } = await isNextItemCompatible(
      currentItem,
      currentTeamResult,
      nextItem,
      lineupTeamCache,
    );

    if (!compatible) break;

    if (Array.isArray(payload)) {
      aggregatedArray.push(...payload);
    } else {
      aggregatedArray.push(payload);
    }
    batchItems.push(nextItem);
  }

  return { batchItems, effectivePayload: aggregatedArray };
};

const getCachedMatchRecord = async (
  matchId: string,
  cache?: SyncCacheContext,
): Promise<MatchTeamData | undefined> => {
  if (cache?.matchRecordCache?.has(matchId)) {
    return cache.matchRecordCache.get(matchId) ?? undefined;
  }
  if (!db?.matches) return undefined;
  const matchRecord = await db.matches.get(matchId);
  const matchData = matchRecord as MatchTeamData | undefined;
  cache?.matchRecordCache?.set(matchId, matchData ?? null);
  return matchData;
};

const resolveFallbackTeamEndpoint = async (
  targetEndpoint: string,
  cache?: SyncCacheContext,
): Promise<string> => {
  const matchIdMatch = MATCH_TEAM_ENDPOINT_REGEX.exec(targetEndpoint);
  if (!matchIdMatch?.[1] || !matchIdMatch[2]) {
    return targetEndpoint;
  }

  const matchId = matchIdMatch[1];
  const matchData = await getCachedMatchRecord(matchId, cache);

  const explicitTeamId = matchData?.trackedTeamId ?? matchData?.selectedTeamId;
  if (explicitTeamId) {
    return targetEndpoint.replace(/\/teams\/[^/]+/, `/teams/${explicitTeamId}`);
  }

  return targetEndpoint;
};

const normalizeTeamEndpoint = async (
  endpoint: string,
  payload: unknown,
  actionType?: string,
  cache?: SyncCacheContext,
): Promise<string> => {
  if (!endpoint.includes("/teams/") || !db) {
    return endpoint;
  }

  if (actionType === "DELETE" && endpoint.endsWith("/catch")) {
    return endpoint;
  }

  try {
    const resolvedTeamResult = await resolveBatchTeamId(
      payload,
      cache?.lineupTeamCache,
    );
    if (
      resolvedTeamResult === UNRESOLVED_TEAM_RESULT ||
      resolvedTeamResult === NO_LINEUP_TEAM_RESULT
    ) {
      return await resolveFallbackTeamEndpoint(endpoint, cache);
    }

    return endpoint.replace(/\/teams\/[^/]+/, `/teams/${resolvedTeamResult}`);
  } catch (err) {
    console.warn(
      "Failed to normalize teamId in sync endpoint, falling back to match trackedTeamId or original endpoint:",
      err,
    );
    return await resolveFallbackTeamEndpoint(endpoint, cache);
  }
};

const executeHttpRequest = async (
  actionType: string,
  targetEndpoint: string,
  payload: unknown,
  batchItems: SyncQueueItem[],
): Promise<{ status?: number }> => {
  const batchIds = batchItems
    .map((item) => item.id)
    .filter((id): id is number => id !== undefined)
    .join("-");

  const config = batchIds
    ? { headers: { "X-Idempotency-Key": `sync-batch-${batchIds}` } }
    : undefined;

  if (actionType === "POST") {
    return apiClient.post(targetEndpoint, payload, config);
  }
  if (actionType === "PUT") {
    return apiClient.put(targetEndpoint, payload, config);
  }
  if (actionType === "DELETE") {
    return apiClient.delete(targetEndpoint, config);
  }
  throw new Error(`Unsupported sync actionType: ${actionType}`);
};

const isSuccessStatus = (status?: number): boolean => {
  if (status === undefined) return true;
  return status >= 200 && status < 300;
};

const isUnrecoverableStatus = (status?: number): boolean => {
  if (status === undefined) return false;
  return UNRECOVERABLE_STATUS_CODES.has(status);
};

const deleteBatchQueueItems = async (
  batchItems: SyncQueueItem[],
): Promise<void> => {
  await Promise.all(
    batchItems.map(async (item) => {
      if (item.id !== undefined && db.syncQueue) {
        await db.syncQueue.delete(item.id);
      }
    }),
  );
};

/**
 * Purge fallback without a transaction: if finalization locks the match while
 * entities are being marked terminal, revert them and keep the queue items.
 */
const purgeWithoutTransaction = async (
  batchItems: SyncQueueItem[],
  endpoint: string,
  payload: unknown,
  status?: number,
): Promise<void> => {
  assertPurgeNotSupersededByFinalization(status, endpoint);
  await markEntitiesSynced(endpoint, payload, -1);

  if (shouldRetainRejectedBatch(status, endpoint)) {
    await markEntitiesSynced(endpoint, payload, 0);
    throw new PurgeAbortedForFinalizationError(endpoint);
  }

  await deleteBatchQueueItems(batchItems);
};

const purgeBatchFromSyncQueue = async (
  batchItems: SyncQueueItem[],
  endpoint: string,
  payload: unknown,
  status?: number,
): Promise<void> => {
  if (!db) return;

  if (typeof db.transaction !== "function") {
    await purgeWithoutTransaction(batchItems, endpoint, payload, status);
    return;
  }

  // The finalization lock is rechecked between steps. Throwing aborts the
  // "rw" transaction, which rolls back both `isSynced: -1` and queue deletes.
  const performPurge = async (): Promise<void> => {
    assertPurgeNotSupersededByFinalization(status, endpoint);
    await markEntitiesSynced(endpoint, payload, -1);
    assertPurgeNotSupersededByFinalization(status, endpoint);
    await deleteBatchQueueItems(batchItems);
    assertPurgeNotSupersededByFinalization(status, endpoint);
  };

  const tables = [
    db.playerpresences,
    db.gameevents,
    db.timeanchors,
    db.syncQueue,
  ].filter(Boolean);
  await db.transaction("rw", tables, performPurge);
};

const finalizeBatchSync = async (
  endpoint: string,
  payload: unknown,
  batchItems: SyncQueueItem[],
): Promise<number> => {
  if (!db) return 0;

  const performFinalization = async (): Promise<number> => {
    await markEntitiesSynced(endpoint, payload, 1);
    let count = 0;

    await Promise.all(
      batchItems.map(async (item) => {
        if (item.id !== undefined && db.syncQueue) {
          await db.syncQueue.delete(item.id);
          count++;
        }
      }),
    );

    return count;
  };

  if (typeof db.transaction === "function") {
    const tables = [
      db.playerpresences,
      db.gameevents,
      db.timeanchors,
      db.syncQueue,
    ].filter(Boolean);
    return db.transaction("rw", tables, performFinalization);
  }

  return performFinalization();
};

interface BatchResult {
  syncedCount: number;
  shouldContinue: boolean;
}

const handleUnrecoverableError = async (
  batchItems: SyncQueueItem[],
  endpoint: string,
  payload: unknown,
  status?: number,
): Promise<BatchResult> => {
  console.warn(
    `Unrecoverable sync error (${status ?? "unknown"}) for endpoint ${endpoint}. Purging batch from syncQueue.`,
  );
  try {
    await purgeBatchFromSyncQueue(batchItems, endpoint, payload, status);
    return { syncedCount: 0, shouldContinue: true };
  } catch (purgeErr) {
    if (purgeErr instanceof PurgeAbortedForFinalizationError) {
      console.warn(
        `Sync purge aborted for endpoint ${endpoint} because its match is being finalized. Keeping the batch queued.`,
      );
      return { syncedCount: 0, shouldContinue: false };
    }
    console.error(
      `Failed to purge unrecoverable batch for endpoint ${endpoint}:`,
      purgeErr,
    );
    return { syncedCount: 0, shouldContinue: false };
  }
};

/**
 * Helper to process response status and handle success vs unrecoverable error branches.
 */
const evaluateResponseStatus = async (
  status: number | undefined,
  currentItem: SyncQueueItem,
  effectivePayload: unknown,
  batchItems: SyncQueueItem[],
  options?: ProcessSyncQueueOptions,
): Promise<BatchResult | null> => {
  if (shouldRetainRejectedBatch(status, currentItem.endpoint, options)) {
    return retainRejectedBatch(
      new SyncQueueAbortError(currentItem.endpoint, status),
      currentItem.endpoint,
      options,
    );
  }

  if (isSuccessStatus(status)) {
    const syncedCount = await finalizeBatchSync(
      currentItem.endpoint,
      effectivePayload,
      batchItems,
    );
    return { syncedCount, shouldContinue: true };
  }

  if (isUnrecoverableStatus(status)) {
    return handleUnrecoverableError(
      batchItems,
      currentItem.endpoint,
      effectivePayload,
      status,
    );
  }

  return null;
};

const processSyncBatch = async (
  currentItem: SyncQueueItem,
  effectivePayload: unknown,
  batchItems: SyncQueueItem[],
  cache?: SyncCacheContext,
  options?: ProcessSyncQueueOptions,
): Promise<BatchResult> => {
  try {
    const targetEndpoint = await normalizeTeamEndpoint(
      currentItem.endpoint,
      effectivePayload,
      currentItem.actionType,
      cache,
    );

    if (targetEndpoint === UNRESOLVED_TEAM_RESULT) {
      return { syncedCount: 0, shouldContinue: false };
    }

    const response = await executeHttpRequest(
      currentItem.actionType,
      targetEndpoint,
      effectivePayload,
      batchItems,
    );

    const evaluatedResult = await evaluateResponseStatus(
      response?.status,
      currentItem,
      effectivePayload,
      batchItems,
      options,
    );

    if (evaluatedResult) {
      return evaluatedResult;
    }

    return { syncedCount: 0, shouldContinue: false };
  } catch (err) {
    const status = extractErrorStatus(err);

    if (shouldRetainRejectedBatch(status, currentItem.endpoint, options)) {
      return retainRejectedBatch(err, currentItem.endpoint, options);
    }

    if (isUnrecoverableStatus(status)) {
      return handleUnrecoverableError(
        batchItems,
        currentItem.endpoint,
        effectivePayload,
        status,
      );
    }

    console.error(
      `Sync batch execution failed for endpoint ${currentItem.endpoint}:`,
      err,
    );
    return { syncedCount: 0, shouldContinue: false };
  }
};

/**
 * Waits until neither a queue flush nor a manual completed-period sync is in
 * flight. Re-checks after each settled run, because another run may start
 * before this caller resumes.
 */
export const waitForActiveSyncRun = (): Promise<void> => {
  const current = activeSyncRun ?? activeCompletedPeriodSync;
  if (!current) {
    return Promise.resolve();
  }
  return current.catch(() => undefined).then(() => waitForActiveSyncRun());
};

/**
 * Claims the runner synchronously and starts a flush. Claiming before any
 * queue work starts means a re-entrant call made from inside the flush still
 * sees the runner as busy.
 */
const startSyncRun = (
  targetMatchId?: string,
  options?: ProcessSyncQueueOptions,
): Promise<number> => {
  if (!navigator.onLine || !db?.syncQueue) {
    return Promise.resolve(0);
  }

  const run = Promise.resolve()
    .then(() => runSyncQueue(targetMatchId, options))
    .finally(() => {
      setActiveSyncRun(null);
    });
  setActiveSyncRun(run);
  return run;
};

/**
 * Runs an opt-in flush once the runner is free. It re-checks after every
 * wait and claims the runner synchronously, so concurrent opt-in callers each
 * get their own pass in turn.
 */
const enqueueOptInSyncRun = (
  targetMatchId?: string,
  options?: ProcessSyncQueueOptions,
): Promise<number> => {
  const current = activeSyncRun;
  if (current) {
    return current
      .catch(() => undefined)
      .then(() => enqueueOptInSyncRun(targetMatchId, options));
  }
  return startSyncRun(targetMatchId, options);
};

/**
 * Processes pending syncQueue items with batching for consecutive identical POST endpoints.
 * Optionally scopes execution to a specific match via targetMatchId.
 * Pass `abortOnConflictOrForbidden` to keep `403`/`409` rejections queued
 * and rethrow them. Such callers wait for an in-flight flush and then run
 * their own pass. Default callers return `0` immediately while a flush runs.
 */
export const processSyncQueue = (
  targetMatchId?: string,
  options?: ProcessSyncQueueOptions,
): Promise<number> => {
  if (options?.abortOnConflictOrForbidden === true) {
    return enqueueOptInSyncRun(targetMatchId, options);
  }

  if (activeSyncRun) {
    return Promise.resolve(0);
  }

  return startSyncRun(targetMatchId, options);
};

const runSyncQueue = async (
  targetMatchId?: string,
  options?: ProcessSyncQueueOptions,
): Promise<number> => {
  let processedCount = 0;

  const lineupTeamCache = new Map<string, string | null>();
  const matchRecordCache = new Map<string, MatchTeamData | null>();
  const cache: SyncCacheContext = { lineupTeamCache, matchRecordCache };

  let pendingItems = (await db.syncQueue
    .orderBy("id")
    .toArray()) as SyncQueueItem[];

  if (targetMatchId?.trim()) {
    const prefix = `/Matches/${targetMatchId.trim()}/`;
    pendingItems = pendingItems.filter((item) =>
      item.endpoint?.startsWith(prefix),
    );
  }

  let i = 0;

  while (i < pendingItems.length) {
    if (!navigator.onLine) break;

    const currentItem = pendingItems[i];
    const currentPayload = parsePayload(currentItem.payload);

    if (currentPayload === null) {
      console.error(`Invalid JSON payload in syncQueue item ${currentItem.id}`);
      break;
    }

    const { batchItems, effectivePayload } = await collectBatch(
      pendingItems,
      i,
      currentItem,
      currentPayload,
      lineupTeamCache,
    );

    const { syncedCount, shouldContinue } = await processSyncBatch(
      currentItem,
      effectivePayload,
      batchItems,
      cache,
      options,
    );

    processedCount += syncedCount;
    if (!shouldContinue) {
      break;
    }

    i += batchItems.length;
  }

  return processedCount;
};

const createSkippedCompletedPeriodSync = (): CompletedPeriodSyncResult => ({
  processedQueueItems: 0,
  uploadedPeriodNumbers: [],
});

const runCompletedPeriodSync = async (
  normalizedMatchId: string | undefined,
  normalizedTeamId: string | undefined,
): Promise<CompletedPeriodSyncResult> => {
  // Queued requests (offline uncatch, legacy items) go first, so a legacy
  // tracking item marks its entities synced before sync-batch reads them.
  const processedQueueItems = await processSyncQueue(normalizedMatchId);

  if (
    !normalizedMatchId ||
    !normalizedTeamId ||
    matchLockService.isMatchLocked(normalizedMatchId) ||
    (await countQueuedItems(normalizedMatchId)) > 0
  ) {
    // Without an active match/team there is nothing to batch. A finalization
    // lock or older queued requests for the match must not be overtaken.
    return { processedQueueItems, uploadedPeriodNumbers: [] };
  }

  const { uploaded } = await uploadMatchBatch(
    normalizedMatchId,
    normalizedTeamId,
    { completedPeriodsOnly: true },
  );

  return {
    processedQueueItems,
    uploadedPeriodNumbers: collectSnapshotPeriods(uploaded),
  };
};

/**
 * Manual sync trigger: drains queued requests for the match, then uploads every
 * completed, unsynced period of the match/team via `sync-batch`. Periods that
 * are still open are never uploaded. Skipped while offline or while the match
 * is locked for finalization; concurrent calls share the run in flight.
 */
export const syncCompletedMatchPeriods = (
  matchId?: string | null,
  teamId?: string | null,
): Promise<CompletedPeriodSyncResult> => {
  if (!navigator.onLine) {
    return Promise.resolve(createSkippedCompletedPeriodSync());
  }
  if (activeCompletedPeriodSync) {
    return activeCompletedPeriodSync;
  }

  const normalizedMatchId = matchId?.trim() || undefined;
  if (normalizedMatchId && matchLockService.isMatchLocked(normalizedMatchId)) {
    return Promise.resolve(createSkippedCompletedPeriodSync());
  }

  const run = runCompletedPeriodSync(
    normalizedMatchId,
    teamId?.trim() || undefined,
  ).finally(() => {
    setActiveCompletedPeriodSync(null);
  });
  setActiveCompletedPeriodSync(run);
  return run;
};
