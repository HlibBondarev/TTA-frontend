import {
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { liveQuery } from "dexie";
import {
  db,
  type PlayerPresence,
  type TimeAnchor,
  type TournamentLookup,
} from "../../../db/ttaDatabase";
import { getNextSequenceNumber } from "../../../db/eventService";
import { apiClient } from "../../../api/client";
import { matchLockService } from "../../../services/matchLockService";
import {
  isSyncInProgress,
  subscribeSyncInProgress,
} from "../../../services/syncService";
import {
  calculatePeriodState,
  PERIOD_END_ANCHOR_TYPE,
  PERIOD_START_ANCHOR_TYPE,
} from "../../../utils/periodStateUtils";
import { useAppDispatch, useAppSelector } from "../../../hooks/hooks";
import {
  startPeriodState,
  endPeriodState,
  startStoppageState,
  endStoppageState,
  setPeriodStatePayload,
  incrementSequence,
  incrementPeriodNumber,
  decrementPeriodNumber,
  setGlobalSequenceNumber,
} from "../store/matchSlice";

export {
  calculatePeriodState,
  type CalculatedPeriodState,
} from "../../../utils/periodStateUtils";

export interface EndPeriodResult {
  anchorId: string | undefined;
  isFinal: boolean;
  endTimestamp?: string;
}

/**
 * Helper function to fetch SportConfiguration periodsCount from IndexedDB.
 */
const fetchSportConfigPeriodsCount = async (
  matchId: string,
): Promise<number> => {
  const match = db.matches?.get ? await db.matches.get(matchId) : null;
  if (!match) {
    throw new Error(`Match with ID '${matchId}' not found in local IndexedDB.`);
  }

  let tournament = db.tournaments?.get
    ? await db.tournaments.get(match.tournamentId)
    : null;

  if (!tournament && match.tournamentId) {
    try {
      tournament = await apiClient.get<TournamentLookup>(
        `/Tournaments/${match.tournamentId}`,
      );
      if (tournament && db.tournaments) {
        await db.tournaments.put(tournament);
      }
    } catch (err) {
      console.error(
        `[useMatchLifecycle] Tournament fallback fetch failed for '${
          match.tournamentId
        }':`,
        err,
      );
    }
  }

  if (!tournament) {
    throw new Error(
      `Tournament with ID '${match.tournamentId}' not found for match '${
        matchId
      }'.`,
    );
  }

  const config = db.sportconfigurations?.get
    ? await db.sportconfigurations.get(tournament.configurationId)
    : null;

  if (
    !config ||
    typeof config.periodsCount !== "number" ||
    !Number.isInteger(config.periodsCount) ||
    config.periodsCount <= 0
  ) {
    throw new Error(
      `Invalid or missing periodsCount in SportConfiguration ('${
        tournament.configurationId
      }') for match '${matchId}'.`,
    );
  }

  return config.periodsCount;
};

/**
 * Validates whether starting a target period is allowed given current period state.
 */
const validateTargetPeriod = (
  periodNumber: number,
  isPeriodEnded: boolean,
  targetPeriodNumber?: number,
): boolean => {
  if (isPeriodEnded) {
    return targetPeriodNumber === periodNumber + 1;
  }
  return (
    targetPeriodNumber === undefined || targetPeriodNumber === periodNumber
  );
};

const MATCH_TEAM_INDEX = "[matchId+teamId]";

/**
 * Builds a Dexie collection of time anchors strictly scoped to `(matchId, teamId)`.
 */
const queryTeamAnchors = (matchId: string, teamId: string) =>
  db.timeanchors.where(MATCH_TEAM_INDEX).equals([matchId, teamId]);

const isTeamAnchor = (
  anchor: TimeAnchor | undefined,
  matchId: string,
  teamId: string,
): anchor is TimeAnchor =>
  anchor?.matchId === matchId && anchor.teamId === teamId;

/**
 * Executes Dexie transaction to persist a new team-scoped time anchor. The
 * anchor stays local (`isSynced: 0`) until its completed period is uploaded
 * via `sync-batch`.
 */
const createAndSaveTimeAnchor = async (
  matchId: string,
  teamId: string,
  periodNumber: number,
  type: number,
  explicitTimestamp?: string,
): Promise<string> => {
  const normalizedTeamId = teamId?.trim();
  if (!normalizedTeamId) {
    throw new Error("Missing or empty teamId for logging time anchor.");
  }
  if (matchLockService.isMatchLocked(matchId)) {
    throw new Error(
      `Cannot log time anchor: match ${matchId} is locked for finalization.`,
    );
  }

  const anchorId = crypto.randomUUID();

  await db.transaction(
    "rw",
    [db.timeanchors, db.gameevents, db.playerpresences],
    async () => {
      if (type === PERIOD_START_ANCHOR_TYPE) {
        const existingAnchors = await queryTeamAnchors(
          matchId,
          normalizedTeamId,
        )
          .filter((a) => a.periodNumber === periodNumber)
          .toArray();

        const existingState = calculatePeriodState(existingAnchors);
        if (existingState.isPeriodActive || existingState.isPeriodEnded) {
          throw new Error(
            "Cannot start period: period is already active or ended.",
          );
        }
      }

      const nextSeq = await getNextSequenceNumber();
      const timestamp = explicitTimestamp ?? new Date().toISOString();

      const anchorData: TimeAnchor = {
        id: anchorId,
        matchId,
        teamId: normalizedTeamId,
        periodNumber,
        type,
        timestamp,
        sequenceNumber: nextSeq,
        isSynced: 0,
      };

      await db.timeanchors.add(anchorData);
    },
  );

  return anchorId;
};

/**
 * Deletes a local time anchor unless its match is locked for finalization.
 * A legacy queued request (from a client before completed-period sync) that
 * still carries the anchor is removed too, so an undone anchor is never
 * replayed by the next queue drain.
 */
const deleteTimeAnchor = async (anchorId: string): Promise<void> => {
  await db.transaction("rw", [db.timeanchors, db.syncQueue], async () => {
    const anchor = await db.timeanchors.get(anchorId);
    if (anchor?.matchId && matchLockService.isMatchLocked(anchor.matchId)) {
      throw new Error(
        `Cannot remove time anchor: match ${
          anchor.matchId
        } is locked for finalization.`,
      );
    }

    await db.timeanchors.delete(anchorId);

    const legacyQueueItemIds = await db.syncQueue
      .filter((item) => item.payload.includes(anchorId))
      .primaryKeys();
    await db.syncQueue.bulkDelete(legacyQueueItemIds);
  });
};

/**
 * Rejects Undo End Period while a sync run is in flight: the PeriodEnd anchor
 * and its closed presences may already be on their way to the backend.
 */
const assertNoSyncInProgress = (): void => {
  if (isSyncInProgress()) {
    throw new Error(
      "Cannot revert period end while synchronization is in progress.",
    );
  }
};

/**
 * Checks whether the period has a PeriodEnd anchor that was not synchronized
 * yet (used by a liveQuery subscription to enable "Undo End Period").
 */
const checkUnsyncedEndAnchorExists = async (
  matchId: string,
  teamId: string,
  periodNumber: number,
): Promise<boolean> => {
  if (
    !matchId ||
    !teamId ||
    !db?.timeanchors ||
    matchLockService.isMatchLocked(matchId)
  ) {
    return false;
  }

  const unsyncedEndAnchors = await queryTeamAnchors(matchId, teamId)
    .filter(
      (a) =>
        a.periodNumber === periodNumber &&
        a.type === PERIOD_END_ANCHOR_TYPE &&
        a.isSynced === 0,
    )
    .toArray();

  return unsyncedEndAnchors.length > 0;
};

const findTargetEndAnchor = async (
  matchId: string,
  teamId: string,
  periodNumber: number,
  anchorId?: string | null,
): Promise<TimeAnchor | undefined> => {
  if (!matchId || !teamId || !db?.timeanchors) return undefined;

  if (anchorId && typeof db.timeanchors.get === "function") {
    const directAnchor = await db.timeanchors.get(anchorId);
    if (isTeamAnchor(directAnchor, matchId, teamId)) {
      return directAnchor;
    }
  }

  const endAnchors = await queryTeamAnchors(matchId, teamId)
    .filter(
      (a) =>
        a.periodNumber === periodNumber && a.type === PERIOD_END_ANCHOR_TYPE,
    )
    .toArray();

  if (endAnchors.length === 0) return undefined;

  endAnchors.sort(
    (a, b) =>
      b.sequenceNumber - a.sequenceNumber ||
      b.timestamp.localeCompare(a.timestamp),
  );
  if (anchorId) {
    return endAnchors.find((a) => a.id === anchorId);
  }
  return endAnchors[0];
};

const timestampsMatch = (a?: string | null, b?: string | null): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  const parsedA = Date.parse(a);
  const parsedB = Date.parse(b);
  return (
    !Number.isNaN(parsedA) && !Number.isNaN(parsedB) && parsedA === parsedB
  );
};

/**
 * Loads closed, unsynced presences of the match in the given period.
 */
const loadClosedPlayerPresences = async (
  matchId: string,
  periodNumber: number,
): Promise<PlayerPresence[]> => {
  if (!matchId || !db?.playerpresences || !db?.matchlineups) return [];

  const lineups = await db.matchlineups
    .where("matchId")
    .equals(matchId)
    .toArray();
  const lineupIds = new Set(lineups.map((l) => l.id));

  return db.playerpresences
    .where("periodNumber")
    .equals(periodNumber)
    .filter(
      (p) =>
        p.timeOut !== null &&
        p.isSynced !== 1 &&
        p.isSynced !== -1 &&
        lineupIds.has(p.matchLineupId),
    )
    .toArray();
};

/**
 * Ending a period closes every open presence with the PeriodEnd anchor
 * timestamp and marks it with `closedByPeriodEnd`, so exactly those presences
 * are reopened when the end is undone. Earlier exits (substitutions,
 * disciplinary exits) are never marked, even when they share the anchor
 * millisecond.
 */
const selectPresencesClosedAtPeriodEnd = (
  closedPresences: readonly PlayerPresence[],
  endAnchorTimestamp: string,
): PlayerPresence[] =>
  closedPresences.filter(
    (p) =>
      p.closedByPeriodEnd === true &&
      timestampsMatch(p.timeOut, endAnchorTimestamp),
  );

interface PeriodSnapshot {
  resolvedPeriodNumber: number;
  periodAnchors: TimeAnchor[];
}

const resolveTargetPeriodNumber = (
  allAnchors: readonly TimeAnchor[],
  requestPeriodNumber: number,
  isContextSwitch: boolean,
  overridePeriodNumber?: number,
): number => {
  if (overridePeriodNumber !== undefined) {
    return overridePeriodNumber;
  }
  if (allAnchors.length > 0) {
    const maxPeriod = Math.max(...allAnchors.map((a) => a.periodNumber));
    return isContextSwitch
      ? maxPeriod
      : Math.max(requestPeriodNumber, maxPeriod);
  }
  return isContextSwitch ? 1 : Math.max(1, requestPeriodNumber);
};

/**
 * Resolves the period to display and its anchors from one team's anchor timeline.
 */
const resolvePeriodSnapshot = (
  allAnchors: readonly TimeAnchor[],
  requestPeriodNumber: number,
  isContextSwitch: boolean,
  overridePeriodNumber?: number,
): PeriodSnapshot => {
  const resolvedPeriodNumber = resolveTargetPeriodNumber(
    allAnchors,
    requestPeriodNumber,
    isContextSwitch,
    overridePeriodNumber,
  );
  return {
    resolvedPeriodNumber,
    periodAnchors: allAnchors.filter(
      (a) => a.periodNumber === resolvedPeriodNumber,
    ),
  };
};

const normalizeContextId = (id?: string | null): string | null =>
  id?.trim() || null;

export const useMatchLifecycle = () => {
  const dispatch = useAppDispatch();
  const matchState = useAppSelector((state) => state.match);
  const {
    activeMatchId,
    activeTeamId,
    periodNumber,
    isPeriodActive,
    isInsideStoppage,
    stoppageStartedAt,
    isPeriodEnded,
    globalSequenceNumber,
  } = matchState;

  const [canUndoEndPeriod, setCanUndoEndPeriod] = useState(false);
  const [periodsCount, setPeriodsCount] = useState<number | null>(null);
  const [isLoadingConfig, setIsLoadingConfig] = useState<boolean>(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [isResultModalOpen, setIsResultModalOpen] = useState<boolean>(false);

  const syncRequestIdRef = useRef(0);
  const lastSyncedMatchIdRef = useRef<string | null>(null);
  const lastSyncedTeamIdRef = useRef<string | null>(null);
  const activeMatchIdRef = useRef(activeMatchId);
  const activeTeamIdRef = useRef(activeTeamId);
  const periodNumberRef = useRef(periodNumber);
  const isPeriodActiveRef = useRef(isPeriodActive);
  const isInsideStoppageRef = useRef(isInsideStoppage);
  const stoppageStartedAtRef = useRef(stoppageStartedAt);
  const isPeriodEndedRef = useRef(isPeriodEnded);
  const globalSequenceNumberRef = useRef(globalSequenceNumber);

  useLayoutEffect(() => {
    activeMatchIdRef.current = activeMatchId;
    activeTeamIdRef.current = activeTeamId;
    periodNumberRef.current = periodNumber;
    isPeriodActiveRef.current = isPeriodActive;
    isInsideStoppageRef.current = isInsideStoppage;
    stoppageStartedAtRef.current = stoppageStartedAt;
    isPeriodEndedRef.current = isPeriodEnded;
    globalSequenceNumberRef.current = globalSequenceNumber;
  }, [
    activeMatchId,
    activeTeamId,
    periodNumber,
    isPeriodActive,
    isInsideStoppage,
    stoppageStartedAt,
    isPeriodEnded,
    globalSequenceNumber,
  ]);

  const subscribeToMatchLock = useCallback((callback: () => void) => {
    return matchLockService.subscribe(callback);
  }, []);

  const getMatchLockSnapshot = useCallback(() => {
    return activeMatchId
      ? matchLockService.isMatchLocked(activeMatchId.trim())
      : false;
  }, [activeMatchId]);

  const isMatchLocked = useSyncExternalStore(
    subscribeToMatchLock,
    getMatchLockSnapshot,
    () => false,
  );

  const isSyncing = useSyncExternalStore(
    subscribeSyncInProgress,
    isSyncInProgress,
    () => false,
  );

  useEffect(() => {
    let isMounted = true;

    const resolvePeriodsCount = async () => {
      const normalizedMatchId = activeMatchId?.trim();
      if (!normalizedMatchId) {
        if (isMounted) {
          setPeriodsCount(null);
          setIsLoadingConfig(false);
          setConfigError(null);
        }
        return;
      }

      try {
        setIsLoadingConfig(true);
        setConfigError(null);

        const count = await fetchSportConfigPeriodsCount(normalizedMatchId);
        if (isMounted) {
          setPeriodsCount(count);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          `[useMatchLifecycle] Configuration Resolution Error:`,
          msg,
        );
        if (isMounted) {
          setConfigError(msg);
          setPeriodsCount(null);
        }
      } finally {
        if (isMounted) {
          setIsLoadingConfig(false);
        }
      }
    };

    void resolvePeriodsCount();

    return () => {
      isMounted = false;
    };
  }, [activeMatchId]);

  useEffect(() => {
    const normalizedMatchId = activeMatchId?.trim();
    const normalizedTeamId = activeTeamId?.trim();

    const subscription = liveQuery(() =>
      checkUnsyncedEndAnchorExists(
        normalizedMatchId ?? "",
        normalizedTeamId ?? "",
        periodNumber,
      ),
    ).subscribe({
      next: (canUndo) => setCanUndoEndPeriod(canUndo),
      error: () => setCanUndoEndPeriod(false),
    });

    return () => subscription.unsubscribe();
  }, [activeMatchId, activeTeamId, periodNumber, isPeriodEnded, isMatchLocked]);

  const isCurrentContext = useCallback(
    (
      targetMatchId?: string,
      targetPeriodNumber?: number,
      targetTeamId?: string | null,
    ) => {
      const norm = targetMatchId?.trim();
      return (
        !!norm &&
        norm === activeMatchIdRef.current?.trim() &&
        normalizeContextId(targetTeamId) ===
          normalizeContextId(activeTeamIdRef.current) &&
        (targetPeriodNumber === undefined ||
          targetPeriodNumber === periodNumberRef.current)
      );
    },
    [],
  );

  const isFinalPeriod = useCallback(
    (targetPeriod?: number): boolean => {
      const checkPeriod = targetPeriod ?? periodNumberRef.current;
      if (periodsCount === null) {
        throw new Error(
          `Cannot evaluate isFinalPeriod: periodsCount is not resolved for active match. ${
            configError ?? ""
          }`.trim(),
        );
      }
      return checkPeriod === periodsCount;
    },
    [periodsCount, configError],
  );

  const syncPeriodStateWithDB = useCallback(
    async (
      overrideMatchId?: string,
      overridePeriodNumber?: number,
      overrideTeamId?: string,
    ) => {
      const currentRequestId = ++syncRequestIdRef.current;
      const targetMatchId = (
        overrideMatchId ?? activeMatchIdRef.current
      )?.trim();
      const targetTeamId = (overrideTeamId ?? activeTeamIdRef.current)?.trim();
      const requestPeriodNumber = periodNumberRef.current;

      if (!targetMatchId || !targetTeamId || !db?.timeanchors) return;

      const isStaleRequest = (): boolean =>
        currentRequestId !== syncRequestIdRef.current ||
        targetMatchId !== activeMatchIdRef.current?.trim() ||
        targetTeamId !== activeTeamIdRef.current?.trim() ||
        (overridePeriodNumber ?? requestPeriodNumber) !==
          periodNumberRef.current;

      try {
        const allAnchors = await queryTeamAnchors(
          targetMatchId,
          targetTeamId,
        ).toArray();

        if (isStaleRequest()) {
          return;
        }

        const isContextSwitch =
          lastSyncedMatchIdRef.current !== targetMatchId ||
          lastSyncedTeamIdRef.current !== targetTeamId;

        const { resolvedPeriodNumber, periodAnchors } = resolvePeriodSnapshot(
          allAnchors,
          requestPeriodNumber,
          isContextSwitch,
          overridePeriodNumber,
        );
        const computedState = calculatePeriodState(periodAnchors);

        periodNumberRef.current = resolvedPeriodNumber;
        isPeriodActiveRef.current = computedState.isPeriodActive;
        isInsideStoppageRef.current = computedState.isInsideStoppage;
        stoppageStartedAtRef.current = computedState.stoppageStartedAt;
        isPeriodEndedRef.current = computedState.isPeriodEnded;

        lastSyncedMatchIdRef.current = targetMatchId;
        lastSyncedTeamIdRef.current = targetTeamId;

        dispatch(
          setPeriodStatePayload({
            ...computedState,
            periodNumber: resolvedPeriodNumber,
          }),
        );
      } catch (err) {
        console.error(
          "Failed to sync period state with IndexedDB timeanchors:",
          err,
        );
      }
    },
    [dispatch],
  );

  useEffect(() => {
    const normalizedMatchId = normalizeContextId(activeMatchId);
    const normalizedTeamId = normalizeContextId(activeTeamId);
    const isContextChange =
      lastSyncedMatchIdRef.current !== normalizedMatchId ||
      lastSyncedTeamIdRef.current !== normalizedTeamId;

    if (isContextChange) {
      if (!normalizedMatchId) {
        lastSyncedMatchIdRef.current = null;
        lastSyncedTeamIdRef.current = null;
      }
      void syncPeriodStateWithDB();
    } else {
      void syncPeriodStateWithDB(normalizedMatchId ?? undefined, periodNumber);
    }
  }, [activeMatchId, activeTeamId, periodNumber, syncPeriodStateWithDB]);

  const logTimeAnchor = async (
    type: number,
    targetPeriodNumber?: number,
    explicitTimestamp?: string,
  ): Promise<string> => {
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    if (!normalizedMatchId) {
      throw new Error("No active match ID found for logging time anchor.");
    }

    const anchorPeriod = targetPeriodNumber ?? periodNumberRef.current;
    return createAndSaveTimeAnchor(
      normalizedMatchId,
      activeTeamIdRef.current ?? "",
      anchorPeriod,
      type,
      explicitTimestamp,
    );
  };

  /**
   * Re-syncs period state after a successful anchor write, but only while the
   * initiating match, team, and period are still active. A stale completion for
   * a previous team must never supersede the new team's restoration.
   */
  const syncIfStillCurrentContext = async (
    matchId: string,
    period: number,
    teamId?: string,
  ): Promise<void> => {
    if (!isCurrentContext(matchId, period, teamId)) {
      return;
    }
    await syncPeriodStateWithDB(matchId, period, teamId);
  };

  const removeTimeAnchor = async (anchorId: string) => {
    await deleteTimeAnchor(anchorId);
  };

  const revertStartPeriod = async (
    anchorId?: string | null,
    restorePeriodNumber?: number,
  ) => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (
      normalizedMatchId &&
      matchLockService.isMatchLocked(normalizedMatchId)
    ) {
      throw new Error(
        `Cannot revert period start: match ${
          normalizedMatchId
        } is locked for finalization.`,
      );
    }

    const currentPeriod = periodNumberRef.current;
    if (anchorId) {
      await removeTimeAnchor(anchorId);
    }
    if (!isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)) {
      return;
    }
    const targetPeriodToRestore =
      typeof restorePeriodNumber === "number" &&
      Number.isFinite(restorePeriodNumber) &&
      restorePeriodNumber > 0
        ? restorePeriodNumber
        : currentPeriod;
    periodNumberRef.current = targetPeriodToRestore;
    isPeriodActiveRef.current = false;
    isInsideStoppageRef.current = false;
    isPeriodEndedRef.current = false;
    dispatch(
      setPeriodStatePayload({
        isPeriodActive: false,
        isInsideStoppage: false,
        isPeriodEnded: false,
        ...(targetPeriodToRestore !== currentPeriod
          ? { periodNumber: targetPeriodToRestore }
          : {}),
      }),
    );
    await syncPeriodStateWithDB(normalizedMatchId, targetPeriodToRestore);
  };

  const revertEndPeriod = async (anchorId?: string | null) => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (
      normalizedMatchId &&
      matchLockService.isMatchLocked(normalizedMatchId)
    ) {
      throw new Error(
        `Cannot revert period end: match ${
          normalizedMatchId
        } is locked for finalization.`,
      );
    }
    assertNoSyncInProgress();

    const currentPeriod = periodNumberRef.current;

    const didRevertEndAnchor = await db.transaction(
      "rw",
      [db.timeanchors, db.playerpresences, db.matchlineups, db.syncQueue],
      async (): Promise<boolean> => {
        if (!normalizedMatchId || !normalizedTeamId) return false;

        const targetAnchor = await findTargetEndAnchor(
          normalizedMatchId,
          normalizedTeamId,
          currentPeriod,
          anchorId,
        );
        if (!targetAnchor) {
          return false;
        }
        if (targetAnchor.isSynced === 1) {
          throw new Error(
            "Cannot revert period end: period end anchor has already been synchronized.",
          );
        }

        const closedPresences = await loadClosedPlayerPresences(
          normalizedMatchId,
          currentPeriod,
        );
        const presencesToReopen = selectPresencesClosedAtPeriodEnd(
          closedPresences,
          targetAnchor.timestamp,
        );

        await deleteTimeAnchor(targetAnchor.id);

        if (matchLockService.isMatchLocked(normalizedMatchId)) {
          throw new Error(
            `Cannot complete period end revert: match ${
              normalizedMatchId
            } is locked for finalization.`,
          );
        }
        // A sync that started meanwhile rolls the deletion back as well.
        assertNoSyncInProgress();

        await Promise.all(
          presencesToReopen.map((p) =>
            db.playerpresences.update(p.id, {
              timeOut: null,
              isSynced: 0,
              closedByPeriodEnd: undefined,
            }),
          ),
        );

        return true;
      },
    );

    if (!isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)) {
      return;
    }
    if (didRevertEndAnchor) {
      setIsResultModalOpen(false);
      isPeriodActiveRef.current = true;
      isPeriodEndedRef.current = false;
      dispatch(startPeriodState());
    }
    await syncPeriodStateWithDB(normalizedMatchId, currentPeriod);
  };

  const startPeriod = async (
    targetPeriodNumber?: number,
  ): Promise<string | undefined> => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (!normalizedMatchId) {
      throw new Error("No active match ID found for logging time anchor.");
    }

    const isTargetValid = validateTargetPeriod(
      periodNumberRef.current,
      isPeriodEndedRef.current,
      targetPeriodNumber,
    );

    if (isPeriodActiveRef.current || !isTargetValid) {
      return;
    }

    const priorPeriod = periodNumberRef.current;
    const priorIsPeriodEnded = isPeriodEndedRef.current;
    const priorSequence = globalSequenceNumberRef.current;

    const currentPeriod = targetPeriodNumber ?? periodNumberRef.current;
    if (targetPeriodNumber && targetPeriodNumber !== periodNumberRef.current) {
      dispatch(incrementPeriodNumber());
      periodNumberRef.current = targetPeriodNumber;
    }

    isPeriodActiveRef.current = true;
    isPeriodEndedRef.current = false;

    dispatch(startPeriodState());
    dispatch(incrementSequence());
    globalSequenceNumberRef.current = priorSequence + 1;

    try {
      const anchorId = await logTimeAnchor(0, currentPeriod);
      await syncIfStillCurrentContext(
        normalizedMatchId,
        currentPeriod,
        normalizedTeamId,
      );
      return anchorId;
    } catch (error) {
      if (
        isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)
      ) {
        if (targetPeriodNumber && targetPeriodNumber !== priorPeriod) {
          dispatch(decrementPeriodNumber());
          periodNumberRef.current = priorPeriod;
        }
        isPeriodActiveRef.current = false;
        isPeriodEndedRef.current = priorIsPeriodEnded;
        dispatch(
          setPeriodStatePayload({
            isPeriodActive: false,
            isInsideStoppage: false,
            isPeriodEnded: priorIsPeriodEnded,
            periodNumber: priorPeriod,
          }),
        );
        dispatch(setGlobalSequenceNumber(priorSequence));
        globalSequenceNumberRef.current = priorSequence;
        await syncPeriodStateWithDB(normalizedMatchId, priorPeriod);
      }
      throw error;
    }
  };

  const endPeriod = async (
    explicitTimestamp?: string,
  ): Promise<EndPeriodResult | undefined> => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (!normalizedMatchId) {
      throw new Error("No active match ID found for logging time anchor.");
    }
    if (!isPeriodActiveRef.current || isInsideStoppageRef.current) return;

    const currentPeriod = periodNumberRef.current;
    const isFinal = isFinalPeriod(currentPeriod);
    const priorSequence = globalSequenceNumberRef.current;

    isPeriodActiveRef.current = false;
    isPeriodEndedRef.current = true;

    dispatch(endPeriodState());
    dispatch(incrementSequence());
    globalSequenceNumberRef.current = priorSequence + 1;

    try {
      const anchorId = await logTimeAnchor(1, currentPeriod, explicitTimestamp);
      await syncIfStillCurrentContext(
        normalizedMatchId,
        currentPeriod,
        normalizedTeamId,
      );

      return { anchorId, isFinal };
    } catch (error) {
      if (
        isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)
      ) {
        isPeriodActiveRef.current = true;
        isPeriodEndedRef.current = false;
        dispatch(startPeriodState());
        dispatch(setGlobalSequenceNumber(priorSequence));
        globalSequenceNumberRef.current = priorSequence;
        await syncPeriodStateWithDB(normalizedMatchId, currentPeriod);
      }
      throw error;
    }
  };

  const stopTime = async () => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (!normalizedMatchId) {
      throw new Error("No active match ID found for logging time anchor.");
    }
    if (!isPeriodActiveRef.current || isInsideStoppageRef.current) return;

    const currentPeriod = periodNumberRef.current;
    const priorSequence = globalSequenceNumberRef.current;
    const stopTimestamp = new Date().toISOString();

    isInsideStoppageRef.current = true;
    stoppageStartedAtRef.current = stopTimestamp;

    dispatch(startStoppageState(stopTimestamp));
    dispatch(incrementSequence());
    globalSequenceNumberRef.current = priorSequence + 1;

    try {
      await logTimeAnchor(2, currentPeriod, stopTimestamp);
      await syncIfStillCurrentContext(
        normalizedMatchId,
        currentPeriod,
        normalizedTeamId,
      );
    } catch (error) {
      if (
        isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)
      ) {
        isInsideStoppageRef.current = false;
        stoppageStartedAtRef.current = null;
        dispatch(endStoppageState());
        dispatch(setGlobalSequenceNumber(priorSequence));
        globalSequenceNumberRef.current = priorSequence;
        await syncPeriodStateWithDB(normalizedMatchId, currentPeriod);
      }
      throw error;
    }
  };

  const startTime = async () => {
    ++syncRequestIdRef.current;
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    if (!normalizedMatchId) {
      throw new Error("No active match ID found for logging time anchor.");
    }
    if (!isPeriodActiveRef.current || !isInsideStoppageRef.current) return;

    const currentPeriod = periodNumberRef.current;
    const priorSequence = globalSequenceNumberRef.current;
    const priorStoppageStartedAt = stoppageStartedAtRef.current;

    isInsideStoppageRef.current = false;
    stoppageStartedAtRef.current = null;

    dispatch(endStoppageState());
    dispatch(incrementSequence());
    globalSequenceNumberRef.current = priorSequence + 1;

    try {
      await logTimeAnchor(3, currentPeriod);
      await syncIfStillCurrentContext(
        normalizedMatchId,
        currentPeriod,
        normalizedTeamId,
      );
    } catch (error) {
      if (
        isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)
      ) {
        isInsideStoppageRef.current = true;
        stoppageStartedAtRef.current = priorStoppageStartedAt;
        dispatch(startStoppageState(priorStoppageStartedAt ?? undefined));
        dispatch(setGlobalSequenceNumber(priorSequence));
        globalSequenceNumberRef.current = priorSequence;
        await syncPeriodStateWithDB(normalizedMatchId, currentPeriod);
      }
      throw error;
    }
  };

  const autoCloseActivePeriod = async (): Promise<string | undefined> => {
    const normalizedMatchId = activeMatchIdRef.current?.trim();
    const normalizedTeamId = activeTeamIdRef.current?.trim();
    const currentPeriod = periodNumberRef.current;
    if (!normalizedMatchId || !isPeriodActiveRef.current) return;

    if (isInsideStoppageRef.current) {
      await startTime();
      if (
        !isCurrentContext(normalizedMatchId, currentPeriod, normalizedTeamId)
      ) {
        return;
      }
    }
    const endRes = await endPeriod();
    return endRes?.anchorId;
  };

  const nextPeriod = () => {
    dispatch(incrementPeriodNumber());
  };

  const prevPeriod = () => {
    dispatch(decrementPeriodNumber());
  };

  return {
    periodNumber,
    isPeriodActive,
    isInsideStoppage,
    stoppageStartedAt,
    isPeriodEnded,
    canUndoEndPeriod: canUndoEndPeriod && !isMatchLocked,
    /** `true` while a sync run is in flight; Undo End Period is blocked then. */
    isSyncing,
    globalSequenceNumber,
    periodsCount,
    isLoadingConfig,
    configError,
    isResultModalOpen,
    setIsResultModalOpen,
    isFinalPeriod,
    startPeriod,
    endPeriod,
    autoCloseActivePeriod,
    removeTimeAnchor,
    revertStartPeriod,
    revertEndPeriod,
    stopTime,
    startTime,
    nextPeriod,
    prevPeriod,
    syncPeriodStateWithDB,
  };
};
