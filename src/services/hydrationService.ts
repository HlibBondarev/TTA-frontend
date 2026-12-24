import { apiClient } from "../api/client";
import type { components } from "../api/types";
import { sportService } from "./sportService";
import { saveEventDefinitionsToDb } from "../db/eventService";
import { db } from "../db/ttaDatabase";
import { store } from "../store";
import {
  incrementHydrationVersion,
  type ActionEntry,
} from "../features/matches/store/matchSlice";
import type {
  MatchLookup,
  TrackedMatch,
  MatchLineupLookup,
  TimeAnchor,
  PlayerPresence,
  GameEvent,
  TournamentLookup,
  SportConfigurationLookup,
} from "../db/ttaDatabase";
import type { EventDefinitionResponse } from "./eventDefinitionService";
import {
  UNRECOVERABLE_STATUS_CODES,
  extractErrorStatus,
} from "../utils/syncErrorUtils";
import {
  deleteMatchLocally,
  type DeleteMatchLocallyOptions,
} from "./matchCleanupService";

export class StaleUserError extends Error {
  constructor(message = "Operation aborted due to user account change.") {
    super(message);
    this.name = "StaleUserError";
  }
}

const syncLineups = async (matchId: string, lineups?: MatchLineupLookup[]) => {
  if (!lineups) return;
  await db.matchlineups.where("matchId").equals(matchId).delete();
  if (lineups.length > 0) {
    await db.matchlineups.bulkPut(lineups);
  }
};

/** Anchor payload returned by `GET /Matches/{matchId}/anchors?teamId=...`. */
export type TimeAnchorResponse = components["schemas"]["TimeAnchorResponse"];
type TimeAnchorType = components["schemas"]["TimeAnchorType"];

const MATCH_TEAM_INDEX = "[matchId+teamId]";

/** Maps the OpenAPI `TimeAnchorType` enum onto the numeric Dexie type. */
const LOCAL_ANCHOR_TYPE_BY_API_TYPE: Readonly<Record<TimeAnchorType, number>> =
  {
    PeriodStart: 0,
    PeriodEnd: 1,
    StoppageStart: 2,
    StoppageEnd: 3,
  };

const LOCAL_ANCHOR_TYPES: ReadonlySet<number> = new Set(
  Object.values(LOCAL_ANCHOR_TYPE_BY_API_TYPE),
);

/**
 * Local-only sequence number for hydrated anchors. Hydrated anchors tie on it
 * and fall back to timestamp ordering, while locally logged anchors (>= 1)
 * always sort after them.
 */
const HYDRATED_ANCHOR_SEQUENCE_NUMBER = 0;

/**
 * Resolves the numeric local anchor type from the OpenAPI string enum, while
 * still accepting legacy numeric payloads.
 */
const resolveLocalAnchorType = (
  type: TimeAnchorType | number | undefined,
): number | undefined => {
  if (typeof type === "number") {
    return LOCAL_ANCHOR_TYPES.has(type) ? type : undefined;
  }
  return type === undefined ? undefined : LOCAL_ANCHOR_TYPE_BY_API_TYPE[type];
};

/**
 * Maps a `TimeAnchorResponse` into a synced Dexie `TimeAnchor` for the given
 * team. Returns `null` for anchors of another team or incomplete payloads.
 * A missing `teamId` (legacy response) inherits the hydration team.
 */
export const mapTimeAnchorResponseToLocal = (
  anchor: TimeAnchorResponse,
  matchId: string,
  teamId: string,
): TimeAnchor | null => {
  if (anchor.teamId && anchor.teamId !== teamId) return null;

  const type = resolveLocalAnchorType(anchor.type);
  if (
    !anchor.id ||
    type === undefined ||
    anchor.periodNumber === undefined ||
    !anchor.timestamp
  ) {
    return null;
  }

  return {
    id: anchor.id,
    matchId: anchor.matchId ?? matchId,
    teamId,
    periodNumber: anchor.periodNumber,
    type,
    timestamp: anchor.timestamp,
    ...(anchor.videoTimeSec !== undefined
      ? { videoTimeSec: anchor.videoTimeSec }
      : {}),
    sequenceNumber: HYDRATED_ANCHOR_SEQUENCE_NUMBER,
    isSynced: 1,
  };
};

const isTimeAnchor = (anchor: TimeAnchor | null): anchor is TimeAnchor =>
  anchor !== null;

const syncAnchors = async (
  matchId: string,
  teamId: string,
  anchors?: TimeAnchorResponse[],
) => {
  if (!anchors) return;
  const normalizedTeamId = teamId.trim();
  if (!normalizedTeamId) return;

  await db.timeanchors
    .where(MATCH_TEAM_INDEX)
    .equals([matchId, normalizedTeamId])
    .and((a) => a.isSynced === 1 || a.isSynced === -1)
    .delete();

  const syncedAnchors = anchors
    .map((anchor) =>
      mapTimeAnchorResponseToLocal(anchor, matchId, normalizedTeamId),
    )
    .filter(isTimeAnchor);
  if (syncedAnchors.length > 0) {
    await db.timeanchors.bulkPut(syncedAnchors);
  }
};

const syncPresence = async (
  matchLineupIds: Set<string>,
  presence?: PlayerPresence[],
) => {
  if (!presence) return;

  const syncedKeys = await db.playerpresences
    .filter(
      (p) =>
        matchLineupIds.has(p.matchLineupId) &&
        (p.isSynced === 1 || p.isSynced === -1),
    )
    .primaryKeys();

  if (syncedKeys.length > 0) {
    await db.playerpresences.bulkDelete(syncedKeys as string[]);
  }

  if (presence.length > 0) {
    const pendingPresenceIds = new Set<string>(
      (await db.playerpresences
        .filter((p) => p.isSynced === 0)
        .primaryKeys()) as string[],
    );
    const syncedPresence = presence
      .filter((p) => !pendingPresenceIds.has(p.id))
      .map((p) => ({ ...p, isSynced: 1 }));
    if (syncedPresence.length > 0) {
      await db.playerpresences.bulkPut(syncedPresence);
    }
  }
};

const mergeEventDisciplinarySnapshot = (
  incoming: GameEvent,
  existing?: GameEvent,
): GameEvent => ({
  ...incoming,
  ...(incoming.foulImpact === undefined && existing?.foulImpact !== undefined
    ? { foulImpact: existing.foulImpact }
    : {}),
  ...(incoming.penaltyDurationSeconds === undefined &&
  existing?.penaltyDurationSeconds !== undefined
    ? { penaltyDurationSeconds: existing.penaltyDurationSeconds }
    : {}),
  isSynced: 1,
});

const syncEvents = async (
  matchLineupIds: Set<string>,
  events?: GameEvent[],
) => {
  if (!events) return;

  const existingSyncedCollection = db.gameevents.filter(
    (e) =>
      matchLineupIds.has(e.matchLineupId) &&
      (e.isSynced === 1 || e.isSynced === -1),
  );
  const existingSyncedEvents: GameEvent[] =
    typeof existingSyncedCollection.toArray === "function"
      ? await existingSyncedCollection.toArray()
      : [];
  const existingById = new Map(existingSyncedEvents.map((e) => [e.id, e]));

  const syncedKeys =
    existingSyncedEvents.length > 0
      ? existingSyncedEvents.map((e) => e.id)
      : ((await existingSyncedCollection.primaryKeys()) as string[]);

  if (syncedKeys.length > 0) {
    await db.gameevents.bulkDelete(syncedKeys);
  }

  if (events.length > 0) {
    const pendingEventIds = new Set<string>(
      (await db.gameevents
        .filter((e) => e.isSynced === 0)
        .primaryKeys()) as string[],
    );
    const syncedEvents = events
      .filter((e) => !pendingEventIds.has(e.id))
      .map((e) => mergeEventDisciplinarySnapshot(e, existingById.get(e.id)));
    if (syncedEvents.length > 0) {
      await db.gameevents.bulkPut(syncedEvents);
    }
  }
};

const fetchTournamentMetadata = async (
  tournamentId: string,
): Promise<{
  tournament: TournamentLookup;
  sportConfig: SportConfigurationLookup;
}> => {
  let tournament: TournamentLookup | null;
  try {
    tournament = await apiClient.get<TournamentLookup>(
      `/Tournaments/${tournamentId}`,
    );
  } catch (tErr) {
    throw new Error(
      `Hydration Metadata Error: Failed to fetch tournament '${tournamentId}' during hydration: ${
        tErr instanceof Error ? tErr.message : String(tErr)
      }`,
      { cause: tErr },
    );
  }

  if (!tournament) {
    throw new Error(
      `Hydration Metadata Error: Tournament '${tournamentId}' returned null during hydration.`,
    );
  }

  const targetSportId = tournament.sportId;
  const targetConfigId = tournament.configurationId;

  if (!targetSportId || !targetConfigId) {
    throw new Error(
      `Hydration Metadata Error: Tournament '${tournamentId}' is missing sportId or configurationId.`,
    );
  }

  let sportConfig: SportConfigurationLookup | null;
  try {
    const configs = await sportService.getSportConfigurations(targetSportId);
    sportConfig = configs.find((c) => c.id === targetConfigId) ?? null;
  } catch (cErr) {
    throw new Error(
      `Hydration Metadata Error: Failed to fetch sport configurations for sport '${targetSportId}': ${
        cErr instanceof Error ? cErr.message : String(cErr)
      }`,
      { cause: cErr },
    );
  }

  if (!sportConfig) {
    throw new Error(
      `Hydration Metadata Error: SportConfiguration '${targetConfigId}' not found for sport '${targetSportId}'.`,
    );
  }

  return { tournament, sportConfig };
};

/**
 * Returns `true` when a local match record backs an active tracking session.
 *
 * The explicit `isLocalDraft` flag wins, so interrupted tracking of the 2nd team
 * of an already-scored match is still detected. Legacy records without the flag
 * fall back to "result not yet recorded" detection.
 */
export const isActiveLocalDraft = (
  match:
    | Pick<MatchLookup, "isLocalDraft" | "homeScore" | "guestScore">
    | null
    | undefined,
): boolean => {
  if (!match) return false;
  if (match.isLocalDraft !== undefined) return match.isLocalDraft;
  return match.homeScore == null || match.guestScore == null;
};

const isLaterAnchor = (candidate: TimeAnchor, current: TimeAnchor): boolean => {
  if (candidate.sequenceNumber !== current.sequenceNumber) {
    return candidate.sequenceNumber > current.sequenceNumber;
  }
  return candidate.timestamp.localeCompare(current.timestamp) > 0;
};

/**
 * Resolves the team of the latest local time anchor of a match. Anchors are
 * always team-scoped and stay in `db.timeanchors` until the match is purged,
 * so they identify the tracked team when the match record lacks it.
 */
const resolveTeamIdFromAnchors = async (
  matchId: string,
): Promise<string | undefined> => {
  if (!db.timeanchors) return undefined;
  const anchors = await db.timeanchors
    .where("matchId")
    .equals(matchId)
    .toArray();

  let latest: TimeAnchor | undefined;
  for (const anchor of anchors) {
    if (anchor.teamId?.trim() && (!latest || isLaterAnchor(anchor, latest))) {
      latest = anchor;
    }
  }
  return latest?.teamId.trim();
};

/**
 * Legacy fallback: older clients queued `POST /Matches/{matchId}/teams/{teamId}/catch`
 * requests, whose endpoint names the tracked team.
 */
const resolveTeamIdFromLegacyCatchItem = async (
  matchId: string,
): Promise<string | undefined> => {
  if (!db.syncQueue) return undefined;
  const matchPrefix = `/Matches/${matchId}/teams/`;
  const catchItem = (await db.syncQueue.toArray()).find(
    (item) =>
      item.actionType === "POST" &&
      item.endpoint?.startsWith(matchPrefix) &&
      item.endpoint?.endsWith("/catch"),
  );
  const parts = catchItem?.endpoint.split("/") ?? [];
  const teamsIndex = parts.indexOf("teams");
  return teamsIndex === -1 ? undefined : parts[teamsIndex + 1] || undefined;
};

type TrackedTeamResolver = (matchId: string) => Promise<string | undefined>;

/** Fallback sources for the tracked team, in priority order. */
const TRACKED_TEAM_RESOLVERS: readonly TrackedTeamResolver[] = [
  resolveTeamIdFromAnchors,
  resolveTeamIdFromLegacyCatchItem,
];

const resolveTeamIdSafely = async (
  resolveTeamId: TrackedTeamResolver,
  matchId: string,
): Promise<string | undefined> => {
  try {
    return await resolveTeamId(matchId);
  } catch (err) {
    console.error("Failed to recover trackedTeamId for local match:", err);
    return undefined;
  }
};

/**
 * Recovers the tracked team of a local draft from match metadata first, then
 * from its team-scoped time anchors, and finally from a legacy queued catch
 * request. Tracking data is never read from `db.syncQueue`.
 */
const recoverTrackedTeamId = async (
  match: TrackedMatch,
  explicitTeamId?: string,
): Promise<string | undefined> => {
  const knownTeamId =
    explicitTeamId?.trim() || match.trackedTeamId || match.selectedTeamId;
  if (knownTeamId) return knownTeamId;

  for (const resolveTeamId of TRACKED_TEAM_RESOLVERS) {
    const recoveredTeamId = await resolveTeamIdSafely(resolveTeamId, match.id);
    if (recoveredTeamId) return recoveredTeamId;
  }
  return undefined;
};

export const checkUnfinishedMatch = async (
  userId?: string,
): Promise<TrackedMatch | null> => {
  if (!db?.matches || !userId) return null;
  const matches = await db.matches.toArray();
  const match = matches.find(
    (m) => isActiveLocalDraft(m) && m.userId === userId,
  );
  if (!match) return null;

  return {
    ...match,
    trackedTeamId: await recoverTrackedTeamId(match as TrackedMatch),
  };
};

const recoverPeriodFromAnchors = async (
  matchId: string,
  teamId?: string,
): Promise<number> => {
  if (!db?.timeanchors) return 1;
  const normalizedTeamId = teamId?.trim();
  const anchors = normalizedTeamId
    ? await db.timeanchors
        .where(MATCH_TEAM_INDEX)
        .equals([matchId, normalizedTeamId])
        .toArray()
    : await db.timeanchors.where("matchId").equals(matchId).toArray();

  return anchors.length > 0
    ? Math.max(...anchors.map((a) => a.periodNumber))
    : 1;
};

const refreshShotMapBackground = (
  sportId?: string,
  configurationId?: string,
  preRequestMaxPersonalFouls?: number | null,
): Promise<SportConfigurationLookup | undefined> => {
  if (!sportId || !configurationId) return Promise.resolve(undefined);

  return sportService
    .getSportConfigurations(sportId)
    .then(async (configs) => {
      const freshConfig = configs.find((c) => c.id === configurationId);
      if (freshConfig) {
        let finalConfig: SportConfigurationLookup | undefined;
        await db.transaction("rw", db.sportconfigurations, async () => {
          const cachedConfig =
            await db.sportconfigurations.get(configurationId);
          const canApplyFreshMaxPersonalFouls =
            freshConfig.maxPersonalFouls !== undefined &&
            cachedConfig?.maxPersonalFouls === preRequestMaxPersonalFouls;
          const baseFreshConfig = { ...freshConfig };
          if (!canApplyFreshMaxPersonalFouls) {
            delete baseFreshConfig.maxPersonalFouls;
          }
          const updatedConfig = {
            ...baseFreshConfig,
            ...cachedConfig,
            ...(canApplyFreshMaxPersonalFouls
              ? { maxPersonalFouls: freshConfig.maxPersonalFouls }
              : {}),
            playground:
              cachedConfig?.playground || freshConfig.playground || null,
            shotMap: cachedConfig?.shotMap || freshConfig.shotMap || null,
          };
          await db.sportconfigurations.put(updatedConfig);
          finalConfig = updatedConfig;
        });
        return finalConfig;
      }
      return undefined;
    })
    .catch(() => {
      // Ignore network errors in background
      return undefined;
    });
};

const recoverSportConfigurationLimits = async (
  matchId: string,
): Promise<{
  activePlayersLimit: number;
  maxPersonalFouls?: number | null;
  refreshPromise?: Promise<SportConfigurationLookup | undefined>;
}> => {
  if (!db?.matches || !db?.tournaments || !db?.sportconfigurations) {
    throw new Error(
      "Match Recovery Error: Required IndexedDB tables are unavailable.",
    );
  }

  const match = await db.matches.get(matchId);
  if (!match?.tournamentId) {
    throw new Error(
      `Match Recovery Error: Match '${matchId}' or its tournamentId was not found in IndexedDB.`,
    );
  }

  const tournament = await db.tournaments.get(match.tournamentId);
  if (!tournament?.configurationId) {
    throw new Error(
      `Match Recovery Error: Tournament '${match.tournamentId}' or its configurationId was not found in IndexedDB.`,
    );
  }

  const config = await db.sportconfigurations.get(tournament.configurationId);
  if (
    !config ||
    typeof config.activePlayersLimit !== "number" ||
    !Number.isFinite(config.activePlayersLimit) ||
    config.activePlayersLimit <= 0
  ) {
    throw new Error(
      `Match Recovery Error: SportConfiguration '${tournament.configurationId}' was not found or has an invalid activePlayersLimit.`,
    );
  }

  const needsConfigRefresh =
    Boolean(tournament.sportId) &&
    (!config.shotMap || config.maxPersonalFouls === undefined);

  const refreshPromise = needsConfigRefresh
    ? refreshShotMapBackground(
        tournament.sportId,
        tournament.configurationId,
        config.maxPersonalFouls,
      )
    : undefined;

  return {
    activePlayersLimit: config.activePlayersLimit,
    ...(config.maxPersonalFouls !== undefined
      ? { maxPersonalFouls: config.maxPersonalFouls }
      : {}),
    ...(refreshPromise ? { refreshPromise } : {}),
  };
};

export const getMatchRecoveryState = async (
  matchId: string,
  teamId?: string,
): Promise<{
  recoveredPeriod: number;
  activePlayersLimit: number;
  maxPersonalFouls?: number | null;
  refreshPromise?: Promise<SportConfigurationLookup | undefined>;
}> => {
  try {
    const [period, limits] = await Promise.all([
      recoverPeriodFromAnchors(matchId, teamId),
      recoverSportConfigurationLimits(matchId),
    ]);

    return {
      recoveredPeriod: period,
      activePlayersLimit: limits.activePlayersLimit,
      ...(limits.maxPersonalFouls !== undefined
        ? { maxPersonalFouls: limits.maxPersonalFouls }
        : {}),
      ...(limits.refreshPromise
        ? { refreshPromise: limits.refreshPromise }
        : {}),
    };
  } catch (err) {
    const status = extractErrorStatus(err);
    if (status !== undefined && UNRECOVERABLE_STATUS_CODES.has(status)) {
      console.warn(
        `Unrecoverable status code (${status}) encountered while resolving match recovery state for match '${matchId}':`,
        err,
      );
    } else {
      console.error(
        `Failed to resolve match recovery state for match '${matchId}':`,
        err,
      );
    }
    throw err;
  }
};

export const recoverRecentActions = async (
  matchId: string,
): Promise<ActionEntry[]> => {
  if (!db?.gameevents || !db?.matchlineups || !matchId) return [];

  try {
    const lineups = await db.matchlineups
      .where("matchId")
      .equals(matchId)
      .toArray();

    if (lineups.length === 0) return [];

    const lineupMap = new Map<string, number>();
    for (const l of lineups) {
      lineupMap.set(l.id, l.number);
    }

    const lineupIds = Array.from(lineupMap.keys());

    const events = await db.gameevents
      .where("matchLineupId")
      .anyOf(lineupIds)
      .toArray();

    if (events.length === 0) return [];

    events.sort((a, b) => {
      if (b.sequenceNumber !== a.sequenceNumber) {
        return b.sequenceNumber - a.sequenceNumber;
      }
      return (
        new Date(b.createdAt || b.eventTimestamp).getTime() -
        new Date(a.createdAt || a.eventTimestamp).getTime()
      );
    });

    const eventDefIds = Array.from(
      new Set(events.map((e) => e.eventDefinitionId)),
    );

    const definitions = await db.eventdefinitions
      .where("id")
      .anyOf(eventDefIds)
      .toArray();

    const defMap = new Map<string, { name: string; isPositive: boolean }>();
    for (const def of definitions) {
      const isPos =
        def.isPositive ??
        (def as unknown as Record<string, unknown>).ispositive;
      defMap.set(def.id, {
        name: def.name,
        isPositive: Boolean(isPos),
      });
    }

    return events.map((e) => {
      const defInfo = defMap.get(e.eventDefinitionId);
      return {
        id: e.id,
        playerNumber: lineupMap.get(e.matchLineupId) ?? 0,
        actionName: defInfo?.name ?? "Unknown",
        isPositive: defInfo?.isPositive ?? true,
        timestamp: e.eventTimestamp || e.createdAt,
        matchLineupId: e.matchLineupId,
        eventDefinitionId: e.eventDefinitionId,
        isLeadToGoal: Boolean(e.isLeadToGoal),
        isSynced: e.isSynced,
        periodNumber: e.periodNumber,
      };
    });
  } catch (err) {
    console.error("Failed to recover recent match actions:", err);
    return [];
  }
};

const purgePendingMatchMutations = async (matchId: string): Promise<void> => {
  if (!db.syncQueue) return;
  const endpointPrefix = `/Matches/${matchId}`;
  const idsToPurge = (await db.syncQueue
    .filter(
      (item) =>
        (item.endpoint === endpointPrefix ||
          item.endpoint.startsWith(`${endpointPrefix}/`)) &&
        (item.actionType === "POST" || item.actionType === "PUT"),
    )
    .primaryKeys()) as number[];

  if (idsToPurge.length > 0) {
    await db.syncQueue.bulkDelete(idsToPurge);
  }
};

const deleteLocalMatchEntities = async (
  matchId: string,
  options?: DeleteMatchLocallyOptions,
): Promise<void> => {
  await deleteMatchLocally(matchId, options);
};

const dispatchUncatchPostCommit = async (
  catchEndpoint: string,
  stagedSyncQueueId?: number,
): Promise<void> => {
  try {
    await apiClient.delete(catchEndpoint);
    if (stagedSyncQueueId !== undefined && db.syncQueue) {
      await db.syncQueue.delete(stagedSyncQueueId);
    }
  } catch (err) {
    if (err instanceof StaleUserError) throw err;

    const status = extractErrorStatus(err);
    if (status !== undefined && UNRECOVERABLE_STATUS_CODES.has(status)) {
      console.warn(
        `Uncatch match API call failed online with unrecoverable status (${status}). Purging staged syncQueue item:`,
        err,
      );
      if (stagedSyncQueueId !== undefined && db.syncQueue) {
        await db.syncQueue.delete(stagedSyncQueueId);
      }
      return;
    }

    console.warn(
      "Uncatch match API call failed online, fallback to syncQueue:",
      err,
    );
  }
};

export const discardUnfinishedMatch = async (
  matchId: string,
  teamId?: string,
  checkFreshness?: () => void,
  userId?: string,
) => {
  if (!db?.matches) return;

  const tables = [
    db.matches,
    db.matchlineups,
    db.playerpresences,
    db.gameevents,
    db.timeanchors,
    db.syncQueue,
  ].filter(Boolean);

  let stagedCatchEndpoint: string | null = null;
  let stagedSyncQueueId: number | undefined = undefined;

  await db.transaction("rw", tables, async () => {
    checkFreshness?.();

    const match = (await db.matches.get(matchId)) as TrackedMatch | undefined;

    if (!match || !isActiveLocalDraft(match)) {
      return;
    }

    if (userId?.trim() && match.userId && match.userId !== userId.trim()) {
      return;
    }

    const effectiveTeamId = await recoverTrackedTeamId(match, teamId);

    checkFreshness?.();

    await purgePendingMatchMutations(matchId);

    if (effectiveTeamId?.trim() && db.syncQueue) {
      stagedCatchEndpoint = `/Matches/${matchId}/teams/${effectiveTeamId.trim()}/catch`;
      stagedSyncQueueId = await db.syncQueue.put({
        actionType: "DELETE",
        endpoint: stagedCatchEndpoint,
        payload: "{}",
        createdAt: new Date().toISOString(),
      });
    }

    await deleteLocalMatchEntities(matchId, {
      preserveDeleteQueueItems: true,
      force: true,
    });
    checkFreshness?.();
  });

  if (stagedCatchEndpoint && navigator.onLine) {
    try {
      checkFreshness?.();
    } catch (err) {
      if (
        err instanceof StaleUserError ||
        (err instanceof Error && err.name === "StaleUserError")
      ) {
        return;
      }
      throw err;
    }
    await dispatchUncatchPostCommit(stagedCatchEndpoint, stagedSyncQueueId);
  }
};

const verifyAndStoreMatch = async (
  matchId: string,
  match: MatchLookup | undefined,
  userId?: string,
  teamId?: string,
): Promise<void> => {
  if (!match || !db.matches) return;
  const existingMatch = (await db.matches.get(matchId)) as
    TrackedMatch | undefined;
  if (
    userId?.trim() &&
    existingMatch?.userId &&
    existingMatch.userId !== userId.trim()
  ) {
    throw new Error("Match draft belongs to another user.");
  }
  const effectiveUserId = userId?.trim()
    ? userId.trim()
    : existingMatch?.userId;

  const effectiveTrackedTeamId =
    teamId?.trim() ||
    existingMatch?.trackedTeamId ||
    existingMatch?.selectedTeamId;

  const matchToStore: MatchLookup = {
    ...match,
    ...(effectiveUserId ? { userId: effectiveUserId } : {}),
    ...(effectiveTrackedTeamId
      ? { trackedTeamId: effectiveTrackedTeamId }
      : {}),
    // The hydrated record backs an active tracking session, even when the
    // match result was already recorded during tracking of the other team.
    isLocalDraft: true,
  };
  await db.matches.put(matchToStore);
};

interface HydrationPayloads {
  lineups?: MatchLineupLookup[];
  anchors?: TimeAnchorResponse[];
  presence?: PlayerPresence[];
  events?: GameEvent[];
  definitions?: EventDefinitionResponse[];
}

const persistHydrationPayloads = async (
  matchId: string,
  teamId: string | undefined,
  sportId: string | undefined,
  payloads: HydrationPayloads,
  userId?: string,
): Promise<void> => {
  const existingLineups = await db.matchlineups
    .where("matchId")
    .equals(matchId)
    .toArray();

  const matchLineupIds = new Set<string>([
    ...existingLineups.map((lineup) => lineup.id),
    ...(payloads.lineups ?? []).map((lineup) => lineup.id),
  ]);

  await syncLineups(matchId, payloads.lineups);
  if (teamId) {
    await syncAnchors(matchId, teamId, payloads.anchors);
  }
  await syncPresence(matchLineupIds, payloads.presence);
  await syncEvents(matchLineupIds, payloads.events);

  if (payloads.definitions && sportId) {
    const definitions = payloads.definitions
      .filter((def): def is EventDefinitionResponse & { id: string } =>
        Boolean(def.id),
      )
      .map((def, idx) => ({
        id: def.id,
        sportId,
        name: def.name ?? "",
        shortName: def.shortName ?? "",
        isPositive: Boolean(def.isPositive),
        isShot: Boolean(def.isShot),
        score: def.score ?? 0,
        ...(def.foulImpact !== undefined ? { foulImpact: def.foulImpact } : {}),
        ...(def.penaltyDurationSeconds !== undefined
          ? { penaltyDurationSeconds: def.penaltyDurationSeconds }
          : {}),
        ...(def.isTeamEvent !== undefined
          ? { isTeamEvent: def.isTeamEvent }
          : {}),
        isCustom: def.isCustom,
        isEnabled: def.isEnabled ?? true,
        sortOrder: def.sortOrder ?? idx + 1,
      }));

    await saveEventDefinitionsToDb(definitions, sportId, userId);
  }
};

interface MatchHydrationContext {
  matchId: string;
  teamId?: string;
  match?: MatchLookup;
  tournament?: TournamentLookup | null;
  sportConfig?: SportConfigurationLookup | null;
  payloads: HydrationPayloads;
  userId?: string;
  checkFreshness?: () => void;
}

const executeMatchTransaction = async (
  context: MatchHydrationContext,
): Promise<void> => {
  const {
    matchId,
    teamId,
    match,
    tournament,
    sportConfig,
    payloads,
    userId,
    checkFreshness,
  } = context;

  await db.transaction(
    "rw",
    [
      db.matches,
      db.tournaments,
      db.sportconfigurations,
      db.matchlineups,
      db.timeanchors,
      db.playerpresences,
      db.gameevents,
      db.eventdefinitions,
      db.usereventpresets,
    ],
    async () => {
      checkFreshness?.();

      await verifyAndStoreMatch(matchId, match, userId, teamId);
      if (tournament) await db.tournaments.put(tournament);
      if (sportConfig) await db.sportconfigurations.put(sportConfig);

      await persistHydrationPayloads(
        matchId,
        teamId,
        tournament?.sportId ?? sportConfig?.sportId,
        payloads,
        userId,
      );

      checkFreshness?.();
    },
  );
};

const getTournamentAndConfig = async (match?: MatchLookup) => {
  if (!match?.tournamentId) {
    return { tournament: null, sportConfig: null };
  }
  const metadata = await fetchTournamentMetadata(match.tournamentId);
  return { tournament: metadata.tournament, sportConfig: metadata.sportConfig };
};

export const hydrateMatchData = async (
  matchId: string,
  teamId: string,
  userId?: string,
  checkFreshness?: () => void,
): Promise<{ success: boolean }> => {
  const [match, lineups, anchors, presence, events, definitions] =
    await Promise.all([
      apiClient.get<MatchLookup>(`/Matches/${matchId}`),
      apiClient.get<MatchLineupLookup[]>(
        `/Matches/${matchId}/teams/${teamId}/lineup`,
      ),
      apiClient.get<TimeAnchorResponse[]>(
        `/Matches/${matchId}/anchors?teamId=${encodeURIComponent(teamId)}`,
      ),
      apiClient.get<PlayerPresence[]>(`/Matches/${matchId}/presence`),
      apiClient.get<GameEvent[]>(`/Matches/${matchId}/events`),
      apiClient.get<EventDefinitionResponse[]>(
        `/Matches/${matchId}/event-definitions`,
      ),
    ]);

  checkFreshness?.();
  const { tournament, sportConfig } = await getTournamentAndConfig(match);
  checkFreshness?.();

  await executeMatchTransaction({
    matchId,
    teamId,
    match,
    tournament,
    sportConfig,
    payloads: { lineups, anchors, presence, events, definitions },
    userId,
    checkFreshness,
  });

  store.dispatch(incrementHydrationVersion());

  return { success: true };
};

export const deleteLocalMatchEntitiesForUser = async (
  matchId: string,
  userId?: string,
  options?: DeleteMatchLocallyOptions,
): Promise<void> => {
  const normalizedUserId = userId?.trim();
  if (!normalizedUserId || !db?.matches) return;

  const match = (await db.matches.get(matchId)) as TrackedMatch | undefined;
  if (match?.userId !== normalizedUserId) return;

  await deleteMatchLocally(matchId, { force: true, ...options });
};
