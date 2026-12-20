import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import {
  db,
  type GameEvent,
  type PlayerPresence,
  type TimeAnchor,
} from "../../db/ttaDatabase";
import { apiClient } from "../../api/client";
import { matchLockService } from "../../services/matchLockService";
import { matchFinalizationService } from "../../services/matchFinalizationService";
import {
  getMatchSyncStatus,
  isSyncInProgress,
  processSyncQueue,
  subscribeSyncInProgress,
  syncCompletedMatchPeriods,
  syncMatchBatch,
} from "../../services/syncService";

vi.mock("../../api/client", () => ({
  apiClient: {
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const MATCH_ID = "match-completed-periods";
const TEAM_ID = "team-home";
const OTHER_TEAM_ID = "team-guest";
const SYNC_BATCH_ENDPOINT = `/Matches/${MATCH_ID}/sync-batch`;

interface SyncBatchRequestBody {
  events: Array<{ id: string; periodNumber: number }>;
  anchors: Array<{
    id: string;
    periodNumber: number;
    teamId: string;
    type: number;
    timestamp: string;
  }>;
  presences: Array<{
    id: string;
    periodNumber: number;
    timeOut?: string | null;
  }>;
}

const buildAnchor = (
  id: string,
  periodNumber: number,
  type: number,
  sequenceNumber: number,
  overrides: Partial<TimeAnchor> = {},
): TimeAnchor => ({
  id,
  matchId: MATCH_ID,
  teamId: TEAM_ID,
  periodNumber,
  type,
  timestamp: new Date(
    Date.parse("2026-10-05T10:00:00.000Z") + sequenceNumber * 60_000,
  ).toISOString(),
  sequenceNumber,
  isSynced: 0,
  ...overrides,
});

const buildPresence = (
  id: string,
  periodNumber: number,
  timeOut: string | null,
  overrides: Partial<PlayerPresence> = {},
): PlayerPresence => ({
  id,
  matchLineupId: "lineup-1",
  periodNumber,
  timeIn: "2026-10-05T10:00:00.000Z",
  timeOut,
  sequenceNumber: 1,
  isSynced: 0,
  ...overrides,
});

const buildEvent = (
  id: string,
  periodNumber: number,
  overrides: Partial<GameEvent> = {},
): GameEvent => ({
  id,
  matchLineupId: "lineup-1",
  eventDefinitionId: "def-goal",
  periodNumber,
  eventTimestamp: "2026-10-05T10:03:00.000Z",
  isLeadToGoal: false,
  createdAt: "2026-10-05T10:03:00.000Z",
  sequenceNumber: 1,
  isSynced: 0,
  ...overrides,
});

/**
 * Periods 1 and 2 are completed (ended, every presence closed); period 3 is
 * still running. Nothing has been synced yet.
 */
const seedMatchWithTwoCompletedPeriodsAndOpenThird = async () => {
  await db.matchlineups.add({
    id: "lineup-1",
    matchId: MATCH_ID,
    playerRosterId: null,
    number: 7,
    positionId: null,
  });
  await db.timeanchors.bulkAdd([
    buildAnchor("p1-start", 1, 0, 1),
    buildAnchor("p1-end", 1, 1, 2),
    buildAnchor("p2-start", 2, 0, 3),
    buildAnchor("p2-end", 2, 1, 4),
    buildAnchor("p3-start", 3, 0, 5),
  ]);
  await db.playerpresences.bulkAdd([
    buildPresence("pres-p1", 1, "2026-10-05T10:02:00.000Z"),
    buildPresence("pres-p2", 2, "2026-10-05T10:04:00.000Z"),
    buildPresence("pres-p3", 3, null),
  ]);
  await db.gameevents.bulkAdd([
    buildEvent("evt-p1", 1),
    buildEvent("evt-p2", 2),
    buildEvent("evt-p3", 3),
  ]);
};

/** Server stub that acknowledges every uploaded entity. */
const acknowledgeEverySyncBatchEntity = () => {
  vi.mocked(apiClient.post).mockImplementation(
    async (endpoint: string, body?: unknown) => {
      if (endpoint !== SYNC_BATCH_ENDPOINT) return {};
      const payload = body as SyncBatchRequestBody;
      return {
        syncedEventIds: payload.events.map((e) => e.id),
        syncedAnchorIds: payload.anchors.map((a) => a.id),
        syncedPresenceIds: payload.presences.map((p) => p.id),
      };
    },
  );
};

/**
 * Server stub that applies `duringRequest` while the sync-batch request is in
 * flight, then acknowledges every uploaded entity.
 */
const acknowledgeAfterLocalChange = (duringRequest: () => Promise<unknown>) => {
  vi.mocked(apiClient.post).mockImplementation(
    async (endpoint: string, body?: unknown) => {
      if (endpoint !== SYNC_BATCH_ENDPOINT) return {};
      await duringRequest();
      const payload = body as SyncBatchRequestBody;
      return {
        syncedEventIds: payload.events.map((e) => e.id),
        syncedAnchorIds: payload.anchors.map((a) => a.id),
        syncedPresenceIds: payload.presences.map((p) => p.id),
      };
    },
  );
};

/** A request queued by a client before completed-period sync. */
const queueLegacyPresenceInitialize = (presenceId: string) =>
  db.syncQueue.add({
    actionType: "POST",
    endpoint: `/Matches/${MATCH_ID}/presence/initialize`,
    payload: JSON.stringify({
      periodNumber: 1,
      timeIn: "2026-10-05T10:00:00.000Z",
      presenceItems: [{ id: presenceId, matchLineupId: "lineup-1" }],
    }),
    createdAt: "2026-10-05T10:00:00.000Z",
  });

const seedLineup = () =>
  db.matchlineups.add({
    id: "lineup-1",
    matchId: MATCH_ID,
    playerRosterId: null,
    number: 7,
    positionId: null,
  });

const getSyncBatchBodies = (): SyncBatchRequestBody[] =>
  vi
    .mocked(apiClient.post)
    .mock.calls.filter(([endpoint]) => endpoint === SYNC_BATCH_ENDPOINT)
    .map(([, body]) => body as SyncBatchRequestBody);

const idsOf = (items: ReadonlyArray<{ id: string }>): string[] =>
  items.map((item) => item.id).sort((a, b) => a.localeCompare(b));

const syncedState = async () => ({
  events: Object.fromEntries(
    (await db.gameevents.toArray()).map((e) => [e.id, e.isSynced]),
  ),
  anchors: Object.fromEntries(
    (await db.timeanchors.toArray()).map((a) => [a.id, a.isSynced]),
  ),
  presences: Object.fromEntries(
    (await db.playerpresences.toArray()).map((p) => [p.id, p.isSynced]),
  ),
});

const setNavigatorOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
};

describe("Completed-period sync-batch synchronization (real Dexie)", () => {
  const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "onLine",
  );

  beforeEach(async () => {
    vi.clearAllMocks();
    matchLockService.clearAllMatchLocks();
    setNavigatorOnline(true);
    await Promise.all(db.tables.map((table) => table.clear()));
  });

  afterAll(async () => {
    if (originalOnLineDescriptor) {
      Object.defineProperty(navigator, "onLine", originalOnLineDescriptor);
    }
    await Promise.all(db.tables.map((table) => table.clear()));
  });

  describe("syncCompletedMatchPeriods", () => {
    it("uploads every completed period (P1 and P2 together) in one sync-batch and never the open period", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result).toEqual({
        processedQueueItems: 0,
        uploadedPeriodNumbers: [1, 2],
      });
      const bodies = getSyncBatchBodies();
      expect(bodies).toHaveLength(1);
      expect(idsOf(bodies[0].events)).toEqual(["evt-p1", "evt-p2"]);
      expect(idsOf(bodies[0].anchors)).toEqual([
        "p1-end",
        "p1-start",
        "p2-end",
        "p2-start",
      ]);
      expect(idsOf(bodies[0].presences)).toEqual(["pres-p1", "pres-p2"]);

      expect(await syncedState()).toEqual({
        events: { "evt-p1": 1, "evt-p2": 1, "evt-p3": 0 },
        anchors: {
          "p1-start": 1,
          "p1-end": 1,
          "p2-start": 1,
          "p2-end": 1,
          "p3-start": 0,
        },
        presences: { "pres-p1": 1, "pres-p2": 1, "pres-p3": 0 },
      });
    });

    it("uploads only the newly completed period on the next sync", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();
      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      await db.timeanchors.add(buildAnchor("p3-end", 3, 1, 6));
      await db.playerpresences.update("pres-p3", {
        timeOut: "2026-10-05T10:06:00.000Z",
      });
      vi.mocked(apiClient.post).mockClear();

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result.uploadedPeriodNumbers).toEqual([3]);
      const [body] = getSyncBatchBodies();
      expect(idsOf(body.events)).toEqual(["evt-p3"]);
      expect(idsOf(body.anchors)).toEqual(["p3-end", "p3-start"]);
      expect(idsOf(body.presences)).toEqual(["pres-p3"]);
    });

    it("does not treat an ended period with a still-open presence as completed", async () => {
      await db.matchlineups.add({
        id: "lineup-1",
        matchId: MATCH_ID,
        playerRosterId: null,
        number: 7,
        positionId: null,
      });
      await db.timeanchors.bulkAdd([
        buildAnchor("p1-start", 1, 0, 1),
        buildAnchor("p1-end", 1, 1, 2),
      ]);
      await db.playerpresences.add(buildPresence("pres-p1-open", 1, null));
      await db.gameevents.add(buildEvent("evt-p1", 1));

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result.uploadedPeriodNumbers).toEqual([]);
      expect(apiClient.post).not.toHaveBeenCalled();
    });

    it("marks only the IDs acknowledged by the server as synced", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      vi.mocked(apiClient.post).mockResolvedValueOnce({
        syncedEventIds: ["evt-p1"],
        syncedAnchorIds: ["p1-start", "p1-end"],
        syncedPresenceIds: [],
      });

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      const state = await syncedState();
      expect(state.events).toEqual({ "evt-p1": 1, "evt-p2": 0, "evt-p3": 0 });
      expect(state.anchors["p1-end"]).toBe(1);
      expect(state.anchors["p2-end"]).toBe(0);
      expect(state.presences).toEqual({
        "pres-p1": 0,
        "pres-p2": 0,
        "pres-p3": 0,
      });
    });

    it("keeps an event edited while the sync-batch request is in flight unsynced and uploads it next time", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeAfterLocalChange(() =>
        db.gameevents.update("evt-p1", { isLeadToGoal: true }),
      );

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      const editedEvent = await db.gameevents.get("evt-p1");
      expect(editedEvent).toEqual(
        expect.objectContaining({ isLeadToGoal: true, isSynced: 0 }),
      );
      expect((await syncedState()).events["evt-p2"]).toBe(1);

      acknowledgeEverySyncBatchEntity();
      vi.mocked(apiClient.post).mockClear();
      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      const [retryBody] = getSyncBatchBodies();
      expect(idsOf(retryBody.events)).toEqual(["evt-p1"]);
      expect(retryBody.events[0]).toEqual(
        expect.objectContaining({ isLeadToGoal: true }),
      );
      expect((await db.gameevents.get("evt-p1"))?.isSynced).toBe(1);
    });

    it("keeps a presence reopened while the sync-batch request is in flight unsynced", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeAfterLocalChange(() =>
        db.playerpresences.update("pres-p2", { timeOut: null }),
      );

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(await db.playerpresences.get("pres-p2")).toEqual(
        expect.objectContaining({ timeOut: null, isSynced: 0 }),
      );
      expect((await syncedState()).presences["pres-p1"]).toBe(1);
    });

    it("keeps an anchor changed while the sync-batch request is in flight unsynced", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeAfterLocalChange(() =>
        db.timeanchors.update("p2-end", {
          timestamp: "2026-10-05T10:30:00.000Z",
        }),
      );

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect((await db.timeanchors.get("p2-end"))?.isSynced).toBe(0);
      expect((await db.timeanchors.get("p2-start"))?.isSynced).toBe(1);
    });

    it("drains queued requests first so legacy items are not uploaded twice", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();
      await db.syncQueue.add({
        actionType: "POST",
        endpoint: `/Matches/${MATCH_ID}/anchors`,
        payload: JSON.stringify([
          {
            id: "p1-start",
            teamId: TEAM_ID,
            periodNumber: 1,
            type: 0,
            timestamp: "2026-10-05T10:01:00.000Z",
          },
        ]),
        createdAt: "2026-10-05T10:01:00.000Z",
      });

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result.processedQueueItems).toBe(1);
      const endpoints = vi
        .mocked(apiClient.post)
        .mock.calls.map(([endpoint]) => endpoint);
      expect(endpoints).toEqual([
        `/Matches/${MATCH_ID}/anchors`,
        SYNC_BATCH_ENDPOINT,
      ]);
      const [body] = getSyncBatchBodies();
      expect(idsOf(body.anchors)).not.toContain("p1-start");
      expect(await db.syncQueue.count()).toBe(0);
    });

    it("skips the sync-batch while queued requests of the match could not be drained", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      await db.syncQueue.add({
        actionType: "DELETE",
        endpoint: `/Matches/${MATCH_ID}/teams/${OTHER_TEAM_ID}/catch`,
        payload: "{}",
        createdAt: "2026-10-05T10:01:00.000Z",
      });
      vi.mocked(apiClient.delete).mockRejectedValue(
        Object.assign(new Error("Server unavailable"), { status: 503 }),
      );
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      try {
        const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

        expect(result.uploadedPeriodNumbers).toEqual([]);
        expect(apiClient.delete).toHaveBeenCalledWith(
          `/Matches/${MATCH_ID}/teams/${OTHER_TEAM_ID}/catch`,
          expect.anything(),
        );
        expect(getSyncBatchBodies()).toHaveLength(0);
        expect(await db.syncQueue.count()).toBe(1);
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it("still sends a queued offline uncatch request for another match", async () => {
      await db.syncQueue.add({
        actionType: "DELETE",
        endpoint: `/Matches/other-match/teams/${OTHER_TEAM_ID}/catch`,
        payload: "{}",
        createdAt: "2026-10-05T10:01:00.000Z",
      });
      vi.mocked(apiClient.delete).mockResolvedValue({});

      const result = await syncCompletedMatchPeriods(null, null);

      expect(apiClient.delete).toHaveBeenCalledWith(
        `/Matches/other-match/teams/${OTHER_TEAM_ID}/catch`,
        expect.anything(),
      );
      expect(result).toEqual({
        processedQueueItems: 1,
        uploadedPeriodNumbers: [],
      });
      expect(await db.syncQueue.count()).toBe(0);
      expect(apiClient.post).not.toHaveBeenCalled();
    });

    it("does nothing while offline", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      setNavigatorOnline(false);

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result).toEqual({
        processedQueueItems: 0,
        uploadedPeriodNumbers: [],
      });
      expect(apiClient.post).not.toHaveBeenCalled();
    });

    it("does nothing while the match is locked for finalization", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      matchLockService.lockMatchForFinalization(MATCH_ID);

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result.uploadedPeriodNumbers).toEqual([]);
      expect(apiClient.post).not.toHaveBeenCalled();
    });

    it("shares the run in flight instead of uploading twice", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();

      const [first, second] = await Promise.all([
        syncCompletedMatchPeriods(MATCH_ID, TEAM_ID),
        syncCompletedMatchPeriods(MATCH_ID, TEAM_ID),
      ]);

      expect(second).toBe(first);
      expect(getSyncBatchBodies()).toHaveLength(1);
    });

    it("only considers the active team's anchors", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      await db.timeanchors.add(
        buildAnchor("guest-p1-start", 1, 0, 7, { teamId: OTHER_TEAM_ID }),
      );
      acknowledgeEverySyncBatchEntity();

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      const [body] = getSyncBatchBodies();
      expect(body.anchors.every((a) => a.teamId === TEAM_ID)).toBe(true);
      expect((await db.timeanchors.get("guest-p1-start"))?.isSynced).toBe(0);
    });
  });

  describe("syncMatchBatch scopes", () => {
    it("uploads every unsynced row, including the open period, when no scope is given (finalization)", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();

      await syncMatchBatch(MATCH_ID, TEAM_ID);

      const [body] = getSyncBatchBodies();
      expect(idsOf(body.events)).toEqual(["evt-p1", "evt-p2", "evt-p3"]);
      expect(idsOf(body.presences)).toEqual(["pres-p1", "pres-p2", "pres-p3"]);
    });

    it("limits the upload to completed periods with completedPeriodsOnly", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      acknowledgeEverySyncBatchEntity();

      await syncMatchBatch(MATCH_ID, TEAM_ID, { completedPeriodsOnly: true });

      const [body] = getSyncBatchBodies();
      expect(idsOf(body.events)).toEqual(["evt-p1", "evt-p2"]);
    });
  });

  describe("upgrade window: legacy presence/initialize request still queued", () => {
    it("uploads the End Period closure of a presence whose legacy initialize request is drained first", async () => {
      await seedLineup();
      await db.timeanchors.bulkAdd([
        buildAnchor("p1-start", 1, 0, 1),
        buildAnchor("p1-end", 1, 1, 2),
      ]);
      const periodEndTimestamp = "2026-10-05T10:02:00.000Z";
      await db.playerpresences.add(
        buildPresence("pres-legacy", 1, periodEndTimestamp, {
          closedByPeriodEnd: true,
        }),
      );
      await queueLegacyPresenceInitialize("pres-legacy");
      acknowledgeEverySyncBatchEntity();

      const result = await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect(result).toEqual({
        processedQueueItems: 1,
        uploadedPeriodNumbers: [1],
      });
      const [body] = getSyncBatchBodies();
      expect(body.presences).toEqual([
        expect.objectContaining({
          id: "pres-legacy",
          timeOut: periodEndTimestamp,
        }),
      ]);
      expect((await db.playerpresences.get("pres-legacy"))?.isSynced).toBe(1);
      expect(await db.syncQueue.count()).toBe(0);
    });

    it("still marks a presence synced by its legacy initialize request while it stays open", async () => {
      await seedLineup();
      await db.timeanchors.add(buildAnchor("p1-start", 1, 0, 1));
      await db.playerpresences.add(buildPresence("pres-open", 1, null));
      await queueLegacyPresenceInitialize("pres-open");
      vi.mocked(apiClient.post).mockResolvedValue({});

      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);

      expect((await db.playerpresences.get("pres-open"))?.isSynced).toBe(1);
      expect(getSyncBatchBodies()).toHaveLength(0);
    });

    it("uploads the finalization auto-close of a presence whose legacy initialize request is drained first", async () => {
      await seedLineup();
      await db.timeanchors.add(buildAnchor("p1-start", 1, 0, 1));
      await db.playerpresences.add(buildPresence("pres-legacy", 1, null));
      await queueLegacyPresenceInitialize("pres-legacy");
      acknowledgeEverySyncBatchEntity();
      vi.mocked(apiClient.put).mockResolvedValue({});

      await matchFinalizationService.finalizeMatch({
        matchId: MATCH_ID,
        activeTeamId: TEAM_ID,
        homeScore: 5,
        guestScore: 4,
        temperature: null,
        skipResultUpdate: true,
      });

      const [body] = getSyncBatchBodies();
      const periodEnd = body.anchors.find((a) => a.type === 1);
      expect(periodEnd).toBeDefined();
      expect(body.presences).toEqual([
        expect.objectContaining({
          id: "pres-legacy",
          timeOut: periodEnd?.timestamp,
        }),
      ]);
      expect(apiClient.put).toHaveBeenCalledWith(
        `/Matches/${MATCH_ID}/teams/${TEAM_ID}/events/normalize`,
      );
      expect(await db.playerpresences.count()).toBe(0);
    });

    it("aborts finalization without purging when sync-batch confirms only part of the batch", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      vi.mocked(apiClient.post).mockImplementation(
        async (endpoint: string, body?: unknown) => {
          if (endpoint !== SYNC_BATCH_ENDPOINT) return {};
          const payload = body as SyncBatchRequestBody;
          return {
            syncedEventIds: payload.events.map((e) => e.id),
            syncedAnchorIds: payload.anchors.map((a) => a.id),
            syncedPresenceIds: [],
          };
        },
      );

      await expect(
        matchFinalizationService.finalizeMatch({
          matchId: MATCH_ID,
          activeTeamId: TEAM_ID,
          homeScore: 5,
          guestScore: 4,
          temperature: null,
        }),
      ).rejects.toThrow(
        "Cannot finalize match: 3 tracking change(s) were not confirmed by sync-batch.",
      );

      expect(apiClient.put).not.toHaveBeenCalled();
      expect(await db.playerpresences.count()).toBe(3);
      expect(matchLockService.isMatchLocked(MATCH_ID)).toBe(false);
    });
  });

  describe("sync-in-progress store", () => {
    /** Holds the sync-batch request in flight until `release` is called. */
    const holdSyncBatchRequest = () => {
      let release: (response: unknown) => void = () => undefined;
      let fail: (error: Error) => void = () => undefined;
      vi.mocked(apiClient.post).mockImplementation((endpoint: string) => {
        if (endpoint !== SYNC_BATCH_ENDPOINT) return Promise.resolve({});
        return new Promise((resolve, reject) => {
          release = resolve;
          fail = reject;
        });
      });
      return {
        release: (response: unknown) => release(response),
        fail: (error: Error) => fail(error),
      };
    };

    it("reports a manual sync as in progress and notifies only on idle/active transitions", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      const request = holdSyncBatchRequest();
      const listener = vi.fn();
      const unsubscribe = subscribeSyncInProgress(listener);

      expect(isSyncInProgress()).toBe(false);
      const run = syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);
      expect(isSyncInProgress()).toBe(true);

      await vi.waitFor(() => {
        expect(getSyncBatchBodies()).toHaveLength(1);
      });
      // The queue drain started and finished inside the manual sync.
      expect(isSyncInProgress()).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);

      // A default flush requested meanwhile is skipped and stays silent.
      await expect(processSyncQueue(MATCH_ID)).resolves.toBe(0);
      expect(listener).toHaveBeenCalledTimes(1);

      request.release({});
      await run;

      expect(isSyncInProgress()).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);

      unsubscribe();
      acknowledgeEverySyncBatchEntity();
      await syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it("returns to idle and notifies listeners when the sync fails", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      const request = holdSyncBatchRequest();
      const listener = vi.fn();
      const unsubscribe = subscribeSyncInProgress(listener);

      const run = syncCompletedMatchPeriods(MATCH_ID, TEAM_ID);
      await vi.waitFor(() => {
        expect(getSyncBatchBodies()).toHaveLength(1);
      });
      request.fail(new Error("Network down"));
      await run.catch(() => undefined);

      expect(isSyncInProgress()).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);
      unsubscribe();
    });

    it("reports a queue flush as in progress", async () => {
      await seedLineup();
      await queueLegacyPresenceInitialize("pres-legacy");
      let release: (value: unknown) => void = () => undefined;
      vi.mocked(apiClient.post).mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );

      const run = processSyncQueue(MATCH_ID);
      expect(isSyncInProgress()).toBe(true);

      await vi.waitFor(() => {
        expect(apiClient.post).toHaveBeenCalled();
      });
      release({});
      await run;

      expect(isSyncInProgress()).toBe(false);
    });
  });

  describe("getMatchSyncStatus", () => {
    it("separates changes of completed periods from changes of the open period", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();

      expect(await getMatchSyncStatus(MATCH_ID, TEAM_ID)).toEqual({
        readyPeriodNumbers: [1, 2],
        readyItemCount: 8,
        inProgressItemCount: 3,
        queuedItemCount: 0,
      });
    });

    it("excludes synced rows and counts queued requests of the match", async () => {
      await seedMatchWithTwoCompletedPeriodsAndOpenThird();
      await db.gameevents.update("evt-p1", { isSynced: 1 });
      await db.timeanchors.bulkUpdate([
        { key: "p1-start", changes: { isSynced: 1 } },
        { key: "p1-end", changes: { isSynced: 1 } },
      ]);
      await db.playerpresences.update("pres-p1", { isSynced: 1 });
      await db.syncQueue.bulkAdd([
        {
          actionType: "DELETE",
          endpoint: `/Matches/${MATCH_ID}/teams/${OTHER_TEAM_ID}/catch`,
          payload: "{}",
          createdAt: "2026-10-05T10:01:00.000Z",
        },
        {
          actionType: "DELETE",
          endpoint: "/Matches/other-match/teams/team-x/catch",
          payload: "{}",
          createdAt: "2026-10-05T10:01:00.000Z",
        },
      ]);

      expect(await getMatchSyncStatus(MATCH_ID, TEAM_ID)).toEqual({
        readyPeriodNumbers: [2],
        readyItemCount: 4,
        inProgressItemCount: 3,
        queuedItemCount: 1,
      });
    });

    it("reports only queued requests when no match or team is active", async () => {
      await db.syncQueue.add({
        actionType: "DELETE",
        endpoint: "/Matches/other-match/teams/team-x/catch",
        payload: "{}",
        createdAt: "2026-10-05T10:01:00.000Z",
      });

      expect(await getMatchSyncStatus(null, null)).toEqual({
        readyPeriodNumbers: [],
        readyItemCount: 0,
        inProgressItemCount: 0,
        queuedItemCount: 1,
      });
    });
  });
});
