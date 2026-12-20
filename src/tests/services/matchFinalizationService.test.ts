import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { matchFinalizationService } from "../../services/matchFinalizationService";
import { apiClient } from "../../api/client";
import { db } from "../../db/ttaDatabase";
import {
  countUnsyncedMatchTrackingEntities,
  processSyncQueue,
  syncMatchBatch,
  waitForActiveSyncRun,
} from "../../services/syncService";
import { matchLockService } from "../../services/matchLockService";
import { deleteMatchLocally } from "../../services/matchCleanupService";

vi.mock("../../api/client", () => ({
  apiClient: {
    put: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock("../../services/syncService", () => ({
  processSyncQueue: vi.fn().mockResolvedValue(1),
  syncMatchBatch: vi.fn().mockResolvedValue(undefined),
  waitForActiveSyncRun: vi.fn().mockResolvedValue(undefined),
  countUnsyncedMatchTrackingEntities: vi.fn().mockResolvedValue(0),
}));

vi.mock("../../services/matchCleanupService", () => ({
  deleteMatchLocally: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../db/eventService", () => ({
  getNextSequenceNumber: vi.fn().mockResolvedValue(10),
}));

const { mockDelete, mockBulkDelete } = vi.hoisted(() => ({
  mockDelete: vi.fn().mockResolvedValue(1),
  mockBulkDelete: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../db/ttaDatabase", () => {
  return {
    db: {
      gameevents: {
        where: vi.fn().mockReturnValue({
          anyOf: vi.fn().mockReturnValue({
            delete: mockDelete,
          }),
        }),
      },
      playerpresences: {
        update: vi.fn().mockResolvedValue(1),
        where: vi.fn().mockImplementation((field: string) => {
          if (field === "periodNumber") {
            return {
              equals: vi.fn().mockReturnValue({
                filter: vi.fn().mockReturnValue({
                  toArray: vi.fn().mockResolvedValue([]),
                }),
              }),
            };
          }
          return {
            anyOf: vi.fn().mockReturnValue({
              delete: mockDelete,
            }),
          };
        }),
      },
      timeanchors: {
        add: vi.fn().mockResolvedValue("anchor-id"),
        where: vi.fn().mockReturnValue({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([]),
            delete: mockDelete,
          }),
        }),
      },
      matchlineups: {
        where: vi.fn().mockReturnValue({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "lineup-1" }]),
            delete: mockDelete,
          }),
        }),
      },
      syncQueue: {
        add: vi.fn().mockResolvedValue(1),
        count: vi.fn().mockResolvedValue(0),
        filter: vi.fn().mockReturnValue({
          primaryKeys: vi.fn().mockResolvedValue([101]),
          count: vi.fn().mockResolvedValue(0),
        }),
        bulkDelete: mockBulkDelete,
      },
      matches: {
        get: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(1),
        delete: mockDelete,
      },
      transaction: vi.fn((_mode, _tables, cb) => cb()),
    },
  };
});

describe("matchFinalizationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    matchLockService.clearAllMatchLocks();
  });

  it("should throw an error if matchId or activeTeamId is missing", async () => {
    await expect(
      matchFinalizationService.finalizeMatch({
        matchId: "",
        activeTeamId: "team-123",
        homeScore: 10,
        guestScore: 8,
        temperature: 24,
      }),
    ).rejects.toThrow(
      "Missing required matchId or activeTeamId for match finalization.",
    );

    await expect(
      matchFinalizationService.finalizeMatch({
        matchId: "match-123",
        activeTeamId: "",
        homeScore: 10,
        guestScore: 8,
        temperature: 24,
      }),
    ).rejects.toThrow(
      "Missing required matchId or activeTeamId for match finalization.",
    );

    expect(syncMatchBatch).not.toHaveBeenCalled();
    expect(processSyncQueue).not.toHaveBeenCalled();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it("should throw an error if match belongs to another user", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "match-123",
      userId: "user-owner",
    } as unknown as Awaited<ReturnType<typeof db.matches.get>>);

    await expect(
      matchFinalizationService.finalizeMatch({
        matchId: "match-123",
        activeTeamId: "team-123",
        homeScore: 10,
        guestScore: 8,
        temperature: 24,
        userId: "user-other",
      }),
    ).rejects.toThrow("Match match-123 belongs to another user.");

    expect(syncMatchBatch).not.toHaveBeenCalled();
    expect(processSyncQueue).not.toHaveBeenCalled();
    expect(matchLockService.isMatchLocked("match-123")).toBe(false);
  });

  it("should throw an error if match is already locked for finalization", async () => {
    matchLockService.lockMatchForFinalization("match-123");

    await expect(
      matchFinalizationService.finalizeMatch({
        matchId: "match-123",
        activeTeamId: "team-123",
        homeScore: 10,
        guestScore: 8,
        temperature: 24,
      }),
    ).rejects.toThrow(
      "Cannot finalize match match-123: match is currently locked for finalization.",
    );

    expect(syncMatchBatch).not.toHaveBeenCalled();
    expect(processSyncQueue).not.toHaveBeenCalled();
  });

  it("should drain the match sync queue, upload the sync-batch, record result, normalize events, and purge scoped IndexedDB entities on success", async () => {
    const matchId = "00000000-0000-4000-8000-000000000123";
    const params = {
      matchId,
      activeTeamId: "team-456",
      homeScore: 12,
      guestScore: 9,
      temperature: 26.5,
    };

    await matchFinalizationService.finalizeMatch(params);

    expect(syncMatchBatch).toHaveBeenCalledWith(matchId, "team-456");
    expect(countUnsyncedMatchTrackingEntities).toHaveBeenCalledWith(
      matchId,
      "team-456",
    );
    expect(processSyncQueue).toHaveBeenCalledTimes(1);
    expect(processSyncQueue).toHaveBeenCalledWith(matchId, {
      abortOnConflictOrForbidden: true,
    });

    expect(apiClient.put).toHaveBeenNthCalledWith(
      1,
      `/Matches/${matchId}/result`,
      {
        homeScore: 12,
        guestScore: 9,
        temperature: 26.5,
      },
    );

    expect(apiClient.put).toHaveBeenNthCalledWith(
      2,
      `/Matches/${matchId}/teams/team-456/events/normalize`,
    );

    expect(deleteMatchLocally).toHaveBeenCalledWith(matchId);
    expect(matchLockService.isMatchLocked(matchId)).toBe(false);
  });

  describe("skipResultUpdate", () => {
    const recordedMatchId = "match-recorded-1";
    const guestTeamId = "team-guest-2";

    const firstCallOrder = (mockFn: {
      mock: { invocationCallOrder: number[] };
    }): number => mockFn.mock.invocationCallOrder[0];

    it("should skip PUT /result while still auto-closing, syncing, normalizing, and purging locally in order", async () => {
      await matchFinalizationService.finalizeMatch({
        matchId: recordedMatchId,
        activeTeamId: guestTeamId,
        homeScore: 7,
        guestScore: 5,
        temperature: 24,
        skipResultUpdate: true,
      });

      expect(waitForActiveSyncRun).toHaveBeenCalledTimes(1);
      expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      expect(syncMatchBatch).toHaveBeenCalledWith(recordedMatchId, guestTeamId);
      expect(processSyncQueue).toHaveBeenCalledWith(recordedMatchId, {
        abortOnConflictOrForbidden: true,
      });
      expect(db.syncQueue.filter).toHaveBeenCalled();
      expect(apiClient.put).toHaveBeenCalledTimes(1);
      expect(apiClient.put).toHaveBeenCalledWith(
        `/Matches/${recordedMatchId}/teams/${guestTeamId}/events/normalize`,
      );
      expect(apiClient.put).not.toHaveBeenCalledWith(
        `/Matches/${recordedMatchId}/result`,
        expect.anything(),
      );
      expect(deleteMatchLocally).toHaveBeenCalledWith(recordedMatchId);

      // Queued requests (offline uncatch, legacy tracking items) are drained
      // before sync-batch so that nothing is uploaded twice.
      const steps = [
        firstCallOrder(vi.mocked(waitForActiveSyncRun)),
        firstCallOrder(vi.mocked(db.timeanchors.where)),
        firstCallOrder(vi.mocked(processSyncQueue)),
        firstCallOrder(vi.mocked(db.syncQueue.filter)),
        firstCallOrder(vi.mocked(syncMatchBatch)),
        firstCallOrder(vi.mocked(countUnsyncedMatchTrackingEntities)),
        firstCallOrder(vi.mocked(apiClient.put)),
        firstCallOrder(vi.mocked(deleteMatchLocally)),
      ];
      expect(steps).toEqual([...steps].sort((a, b) => a - b));
      expect(matchLockService.isMatchLocked(recordedMatchId)).toBe(false);
    });

    it("should record the result before normalizing when skipResultUpdate is false", async () => {
      await matchFinalizationService.finalizeMatch({
        matchId: recordedMatchId,
        activeTeamId: guestTeamId,
        homeScore: 7,
        guestScore: 5,
        temperature: null,
        skipResultUpdate: false,
      });

      expect(apiClient.put).toHaveBeenNthCalledWith(
        1,
        `/Matches/${recordedMatchId}/result`,
        { homeScore: 7, guestScore: 5, temperature: null },
      );
      expect(apiClient.put).toHaveBeenNthCalledWith(
        2,
        `/Matches/${recordedMatchId}/teams/${guestTeamId}/events/normalize`,
      );
      expect(deleteMatchLocally).toHaveBeenCalledWith(recordedMatchId);
    });

    it("should persist the saved result into the local draft after PUT /result and before PUT /normalize", async () => {
      await matchFinalizationService.finalizeMatch({
        matchId: recordedMatchId,
        activeTeamId: guestTeamId,
        homeScore: 7,
        guestScore: 5,
        temperature: 21.5,
      });

      expect(db.matches.update).toHaveBeenCalledTimes(1);
      expect(db.matches.update).toHaveBeenCalledWith(recordedMatchId, {
        homeScore: 7,
        guestScore: 5,
        temperature: 21.5,
        isLocalDraft: true,
      });

      const [resultPutOrder, normalizePutOrder] = vi.mocked(apiClient.put).mock
        .invocationCallOrder;
      const localUpdateOrder = firstCallOrder(vi.mocked(db.matches.update));
      expect(resultPutOrder).toBeLessThan(localUpdateOrder);
      expect(localUpdateOrder).toBeLessThan(normalizePutOrder);
    });

    it("should keep the persisted result in the local draft when normalization fails after PUT /result", async () => {
      vi.mocked(apiClient.put)
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error("API Error 409: Conflict"));

      await expect(
        matchFinalizationService.finalizeMatch({
          matchId: recordedMatchId,
          activeTeamId: guestTeamId,
          homeScore: 7,
          guestScore: 5,
          temperature: null,
        }),
      ).rejects.toThrow("API Error 409: Conflict");

      expect(db.matches.update).toHaveBeenCalledWith(recordedMatchId, {
        homeScore: 7,
        guestScore: 5,
        temperature: null,
        isLocalDraft: true,
      });
      expect(deleteMatchLocally).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked(recordedMatchId)).toBe(false);
    });

    it("should continue finalization when persisting the saved result locally fails", async () => {
      const consoleWarnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      vi.mocked(db.matches.update).mockRejectedValueOnce(
        new Error("IndexedDB write failed"),
      );

      await matchFinalizationService.finalizeMatch({
        matchId: recordedMatchId,
        activeTeamId: guestTeamId,
        homeScore: 7,
        guestScore: 5,
        temperature: null,
      });

      expect(apiClient.put).toHaveBeenCalledTimes(2);
      expect(deleteMatchLocally).toHaveBeenCalledWith(recordedMatchId);
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        "Failed to persist the recorded match result locally:",
        expect.any(Error),
      );
      consoleWarnSpy.mockRestore();
    });

    it("should surface the normalization error when both the local write and normalization fail after PUT /result", async () => {
      const consoleWarnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      vi.mocked(db.matches.update).mockRejectedValueOnce(
        new Error("IndexedDB write failed"),
      );
      vi.mocked(apiClient.put)
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error("API Error 409: Conflict"));

      await expect(
        matchFinalizationService.finalizeMatch({
          matchId: recordedMatchId,
          activeTeamId: guestTeamId,
          homeScore: 7,
          guestScore: 5,
          temperature: null,
        }),
      ).rejects.toThrow("API Error 409: Conflict");

      expect(apiClient.put).toHaveBeenNthCalledWith(
        1,
        `/Matches/${recordedMatchId}/result`,
        { homeScore: 7, guestScore: 5, temperature: null },
      );
      expect(apiClient.put).toHaveBeenNthCalledWith(
        2,
        `/Matches/${recordedMatchId}/teams/${guestTeamId}/events/normalize`,
      );
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        "Failed to persist the recorded match result locally:",
        expect.any(Error),
      );
      expect(deleteMatchLocally).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked(recordedMatchId)).toBe(false);
      consoleWarnSpy.mockRestore();
    });

    it("should not touch the local draft result when skipResultUpdate is set", async () => {
      await matchFinalizationService.finalizeMatch({
        matchId: recordedMatchId,
        activeTeamId: guestTeamId,
        homeScore: 7,
        guestScore: 5,
        temperature: null,
        skipResultUpdate: true,
      });

      expect(db.matches.update).not.toHaveBeenCalled();
    });

    it("should keep local data and unlock when normalization fails with skipResultUpdate", async () => {
      vi.mocked(apiClient.put).mockRejectedValueOnce(
        new Error("API Error 409: Conflict"),
      );

      await expect(
        matchFinalizationService.finalizeMatch({
          matchId: recordedMatchId,
          activeTeamId: guestTeamId,
          homeScore: 7,
          guestScore: 5,
          temperature: null,
          skipResultUpdate: true,
        }),
      ).rejects.toThrow("API Error 409: Conflict");

      expect(apiClient.put).toHaveBeenCalledTimes(1);
      expect(apiClient.put).toHaveBeenCalledWith(
        `/Matches/${recordedMatchId}/teams/${guestTeamId}/events/normalize`,
      );
      expect(deleteMatchLocally).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked(recordedMatchId)).toBe(false);
    });
  });

  it("should auto-close open active period and active presences in IndexedDB prior to syncQueue flush", async () => {
    const matchId = "match-active-period";
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([
          {
            id: "start-anchor-1",
            matchId,
            periodNumber: 2,
            type: 0, // PeriodStart
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:00:00.000Z",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ id: "lineup-1" }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        filter: vi.fn().mockReturnValueOnce({
          toArray: vi
            .fn()
            .mockResolvedValueOnce([
              { id: "presence-1", matchLineupId: "lineup-1", timeOut: null },
            ]),
        }),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await matchFinalizationService.finalizeMatch({
      matchId,
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    });

    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId,
        periodNumber: 2,
        type: 1, // PeriodEnd
      }),
    );
    // Auto-closed presences are marked like a regular End Period closure, so
    // Undo End Period can reopen them if finalization fails before upload.
    const periodEndAnchor = vi
      .mocked(db.timeanchors.add)
      .mock.calls.map(([anchor]) => anchor)
      .find((anchor) => anchor.type === 1);
    expect(db.playerpresences.update).toHaveBeenCalledWith("presence-1", {
      timeOut: periodEndAnchor?.timestamp,
      isSynced: 0,
      closedByPeriodEnd: true,
    });
    expect(syncMatchBatch).toHaveBeenCalledWith(matchId, "team-456");
    expect(processSyncQueue).toHaveBeenCalledTimes(1);
    expect(processSyncQueue).toHaveBeenCalledWith(matchId, {
      abortOnConflictOrForbidden: true,
    });
  });

  it("should auto-close open active period even when no active presences exist in IndexedDB", async () => {
    const matchId = "match-active-no-presences";
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([
          {
            id: "start-anchor-1",
            matchId,
            periodNumber: 1,
            type: 0, // PeriodStart
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:00:00.000Z",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ id: "lineup-1" }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        filter: vi.fn().mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValueOnce([]),
        }),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await matchFinalizationService.finalizeMatch({
      matchId,
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    });

    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId,
        periodNumber: 1,
        type: 1, // PeriodEnd
      }),
    );
    expect(db.playerpresences.update).not.toHaveBeenCalled();
  });

  it("should auto-close stoppage anchor (type 3) before PeriodEnd anchor when last anchor is StoppageStart (type 2)", async () => {
    const matchId = "match-in-stoppage";
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([
          {
            id: "start-anchor-1",
            matchId,
            periodNumber: 1,
            type: 0, // PeriodStart
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:00:00.000Z",
          },
          {
            id: "stoppage-start-1",
            matchId,
            periodNumber: 1,
            type: 2, // StoppageStart
            sequenceNumber: 2,
            timestamp: "2026-09-03T10:05:00.000Z",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ id: "lineup-1" }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        filter: vi.fn().mockReturnValueOnce({
          toArray: vi
            .fn()
            .mockResolvedValueOnce([
              { id: "presence-1", matchLineupId: "lineup-1", timeOut: null },
            ]),
        }),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await matchFinalizationService.finalizeMatch({
      matchId,
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    });

    expect(db.timeanchors.add).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        matchId,
        teamId: "team-456",
        periodNumber: 1,
        type: 3, // StoppageEnd
      }),
    );

    expect(db.timeanchors.add).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        matchId,
        teamId: "team-456",
        periodNumber: 1,
        type: 1, // PeriodEnd
      }),
    );

    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 3, isSynced: 0 }),
    );
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 1, isSynced: 0 }),
    );
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  describe("auto-close anchor timestamp ordering", () => {
    const FIXED_NOW_ISO = "2026-09-03T10:07:30.000Z";
    const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

    const mockTeamAnchors = (
      matchId: string,
      anchors: Array<{ id: string; type: number; sequenceNumber: number }>,
    ) => {
      vi.mocked(db.timeanchors.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValueOnce(
            anchors.map((anchor, index) => ({
              ...anchor,
              matchId,
              teamId: "team-456",
              periodNumber: 1,
              timestamp: new Date(
                Date.parse("2026-09-03T10:00:00.000Z") + index * 60_000,
              ).toISOString(),
            })),
          ),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);
    };

    const mockOpenPresence = () => {
      vi.mocked(db.matchlineups.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValueOnce([{ id: "lineup-1" }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.playerpresences.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValueOnce({
          filter: vi.fn().mockReturnValueOnce({
            toArray: vi
              .fn()
              .mockResolvedValueOnce([
                { id: "presence-1", matchLineupId: "lineup-1", timeOut: null },
              ]),
          }),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);
    };

    const finalize = (matchId: string) =>
      matchFinalizationService.finalizeMatch({
        matchId,
        activeTeamId: "team-456",
        homeScore: 10,
        guestScore: 8,
        temperature: 25,
      });

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(FIXED_NOW_MS);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("should write StoppageEnd strictly 1 ms before PeriodEnd and close presences at PeriodEnd", async () => {
      const matchId = "match-stoppage-ordering";
      mockTeamAnchors(matchId, [
        { id: "period-start-1", type: 0, sequenceNumber: 1 },
        { id: "stoppage-start-1", type: 2, sequenceNumber: 2 },
      ]);
      mockOpenPresence();

      await finalize(matchId);

      const addedAnchors = vi
        .mocked(db.timeanchors.add)
        .mock.calls.map(([anchor]) => anchor);
      expect(addedAnchors.map((anchor) => anchor.type)).toEqual([3, 1]);

      const [stoppageEnd, periodEnd] = addedAnchors;
      expect(stoppageEnd.timestamp).toBe(FIXED_NOW_ISO);
      expect(Date.parse(periodEnd.timestamp)).toBe(
        Date.parse(stoppageEnd.timestamp) + 1,
      );
      expect(periodEnd.timestamp > stoppageEnd.timestamp).toBe(true);

      expect(db.playerpresences.update).toHaveBeenCalledWith(
        "presence-1",
        expect.objectContaining({ timeOut: periodEnd.timestamp }),
      );

      expect(stoppageEnd).toEqual(
        expect.objectContaining({ teamId: "team-456", isSynced: 0 }),
      );
      expect(periodEnd).toEqual(
        expect.objectContaining({ teamId: "team-456", isSynced: 0 }),
      );
      expect(db.playerpresences.update).toHaveBeenCalledWith(
        "presence-1",
        expect.objectContaining({ isSynced: 0 }),
      );
      expect(db.syncQueue.add).not.toHaveBeenCalled();
    });

    it("should use the base timestamp for PeriodEnd and presences when no stoppage is open", async () => {
      const matchId = "match-no-stoppage-ordering";
      mockTeamAnchors(matchId, [
        { id: "period-start-1", type: 0, sequenceNumber: 1 },
        { id: "stoppage-start-1", type: 2, sequenceNumber: 2 },
        { id: "stoppage-end-1", type: 3, sequenceNumber: 3 },
      ]);
      mockOpenPresence();

      await finalize(matchId);

      const addedAnchors = vi
        .mocked(db.timeanchors.add)
        .mock.calls.map(([anchor]) => anchor);
      expect(addedAnchors).toHaveLength(1);
      expect(addedAnchors[0]).toEqual(
        expect.objectContaining({ type: 1, timestamp: FIXED_NOW_ISO }),
      );
      expect(db.playerpresences.update).toHaveBeenCalledWith(
        "presence-1",
        expect.objectContaining({ timeOut: FIXED_NOW_ISO }),
      );
    });
  });

  it("should auto-close active period when latest anchor is StoppageEnd (type 3)", async () => {
    const matchId = "match-resumed-stoppage";
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([
          {
            id: "start-anchor-1",
            matchId,
            periodNumber: 1,
            type: 0, // PeriodStart
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:00:00.000Z",
          },
          {
            id: "stoppage-start-1",
            matchId,
            periodNumber: 1,
            type: 2, // StoppageStart
            sequenceNumber: 2,
            timestamp: "2026-09-03T10:05:00.000Z",
          },
          {
            id: "stoppage-end-1",
            matchId,
            periodNumber: 1,
            type: 3, // StoppageEnd
            sequenceNumber: 3,
            timestamp: "2026-09-03T10:06:00.000Z",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ id: "lineup-1" }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        filter: vi.fn().mockReturnValueOnce({
          toArray: vi
            .fn()
            .mockResolvedValueOnce([
              { id: "presence-1", matchLineupId: "lineup-1", timeOut: null },
            ]),
        }),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await matchFinalizationService.finalizeMatch({
      matchId,
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    });

    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId,
        periodNumber: 1,
        type: 1, // PeriodEnd
      }),
    );
    expect(db.playerpresences.update).toHaveBeenCalledWith(
      "presence-1",
      expect.objectContaining({
        timeOut: expect.any(String),
      }),
    );
  });

  it("should correctly sort time anchors by timestamp when sequence numbers are identical during auto-close", async () => {
    const matchId = "match-same-seq";
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([
          {
            id: "anchor-1",
            matchId,
            periodNumber: 1,
            type: 0, // PeriodStart
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:00:00.000Z",
          },
          {
            id: "anchor-2",
            matchId,
            periodNumber: 1,
            type: 1, // PeriodEnd
            sequenceNumber: 1,
            timestamp: "2026-09-03T10:15:00.000Z",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    await matchFinalizationService.finalizeMatch({
      matchId,
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    });

    expect(db.timeanchors.add).not.toHaveBeenCalled();
  });

  it("should ABORT finalization if autoCloseOpenPeriodAndPresences transaction fails", async () => {
    vi.mocked(db.transaction).mockImplementationOnce((() =>
      Promise.reject(
        new Error("IndexedDB write failed inside transaction"),
      )) as unknown as typeof db.transaction);

    const params = {
      matchId: "match-123",
      activeTeamId: "team-456",
      homeScore: 10,
      guestScore: 8,
      temperature: 25,
    };

    await expect(
      matchFinalizationService.finalizeMatch(params),
    ).rejects.toThrow("IndexedDB write failed inside transaction");

    expect(syncMatchBatch).not.toHaveBeenCalled();
    expect(processSyncQueue).not.toHaveBeenCalled();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "should ABORT finalization if sync queue still contains pending items for the target match after processSyncQueue (skipResultUpdate: %s)",
    async (skipResultUpdate) => {
      vi.mocked(db.syncQueue.filter).mockReturnValueOnce({
        count: vi.fn().mockResolvedValueOnce(2),
      } as unknown as ReturnType<typeof db.syncQueue.filter>);

      const params = {
        matchId: "match-123",
        activeTeamId: "team-456",
        homeScore: 12,
        guestScore: 9,
        temperature: 26.5,
        skipResultUpdate,
      };

      await expect(
        matchFinalizationService.finalizeMatch(params),
      ).rejects.toThrow(
        "Cannot finalize match: offline sync queue is not empty. Please ensure all pending actions are synchronized.",
      );

      expect(processSyncQueue).toHaveBeenCalledTimes(1);
      expect(processSyncQueue).toHaveBeenCalledWith("match-123", {
        abortOnConflictOrForbidden: true,
      });
      expect(syncMatchBatch).not.toHaveBeenCalled();
      expect(apiClient.put).not.toHaveBeenCalled();
      expect(db.matches.update).not.toHaveBeenCalled();
      expect(deleteMatchLocally).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked("match-123")).toBe(false);
    },
  );

  it("should ABORT IndexedDB purge if record result API fails", async () => {
    vi.mocked(apiClient.put).mockRejectedValueOnce(
      new Error("API Error 500: Server error"),
    );

    const params = {
      matchId: "match-123",
      activeTeamId: "team-456",
      homeScore: 5,
      guestScore: 5,
      temperature: null,
    };

    await expect(
      matchFinalizationService.finalizeMatch(params),
    ).rejects.toThrow("API Error 500: Server error");

    expect(syncMatchBatch).toHaveBeenCalledWith("match-123", "team-456");
    expect(processSyncQueue).toHaveBeenCalledTimes(1);
    expect(processSyncQueue).toHaveBeenCalledWith("match-123", {
      abortOnConflictOrForbidden: true,
    });
    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(deleteMatchLocally).not.toHaveBeenCalled();
  });

  it("should unlock match even if finalization fails with an error", async () => {
    vi.mocked(apiClient.put).mockRejectedValueOnce(new Error("API Failure"));

    await expect(
      matchFinalizationService.finalizeMatch({
        matchId: "match-123",
        activeTeamId: "team-456",
        homeScore: 10,
        guestScore: 8,
        temperature: 25,
      }),
    ).rejects.toThrow("API Failure");

    expect(matchLockService.isMatchLocked("match-123")).toBe(false);
  });
  describe("team-scoped time anchors", () => {
    const sharedMatchId = "match-dual-team";
    const homeTeamId = "team-home";
    const guestTeamId = "team-guest";

    const finalizeFor = (activeTeamId: string) =>
      matchFinalizationService.finalizeMatch({
        matchId: sharedMatchId,
        activeTeamId,
        homeScore: 3,
        guestScore: 2,
        temperature: null,
      });

    it("should inspect only the active team's anchors via the [matchId+teamId] index", async () => {
      const equalsMock = vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      });
      vi.mocked(db.timeanchors.where).mockReturnValueOnce({
        equals: equalsMock,
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      await finalizeFor(guestTeamId);

      expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      expect(equalsMock).toHaveBeenCalledWith([sharedMatchId, guestTeamId]);
      expect(db.timeanchors.add).not.toHaveBeenCalled();
      expect(syncMatchBatch).toHaveBeenCalledWith(sharedMatchId, guestTeamId);
      expect(apiClient.put).toHaveBeenNthCalledWith(
        2,
        `/Matches/${sharedMatchId}/teams/${guestTeamId}/events/normalize`,
      );
    });

    it("should persist teamId on the auto-generated local PeriodEnd anchor of the active team", async () => {
      vi.mocked(db.timeanchors.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValueOnce([
            {
              id: "home-start",
              matchId: sharedMatchId,
              teamId: homeTeamId,
              periodNumber: 3,
              type: 0,
              sequenceNumber: 1,
              timestamp: "2026-09-03T10:00:00.000Z",
              isSynced: 0,
            },
          ]),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      await finalizeFor(homeTeamId);

      expect(db.timeanchors.add).toHaveBeenCalledTimes(1);
      expect(db.timeanchors.add).toHaveBeenCalledWith(
        expect.objectContaining({
          matchId: sharedMatchId,
          teamId: homeTeamId,
          periodNumber: 3,
          type: 1,
          isSynced: 0,
        }),
      );
      expect(db.syncQueue.add).not.toHaveBeenCalled();
      expect(syncMatchBatch).toHaveBeenCalledWith(sharedMatchId, homeTeamId);
    });

    it.each([409, 403])(
      "should propagate a %i response from sync-batch without purging local data",
      async (status) => {
        const conflict = Object.assign(
          new Error(`Sync batch failed (${status})`),
          {
            status,
          },
        );
        vi.mocked(syncMatchBatch).mockRejectedValueOnce(conflict);

        await expect(finalizeFor(homeTeamId)).rejects.toBe(conflict);

        expect(processSyncQueue).toHaveBeenCalledWith(sharedMatchId, {
          abortOnConflictOrForbidden: true,
        });
        expect(syncMatchBatch).toHaveBeenCalledWith(sharedMatchId, homeTeamId);
        expect(apiClient.put).not.toHaveBeenCalled();
        expect(deleteMatchLocally).not.toHaveBeenCalled();
        expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
      },
    );

    it("should abort before PUT /result and PUT /events/normalize without purging when sync-batch confirms only part of the batch", async () => {
      vi.mocked(countUnsyncedMatchTrackingEntities).mockResolvedValueOnce(2);

      await expect(finalizeFor(homeTeamId)).rejects.toThrow(
        "Cannot finalize match: 2 tracking change(s) were not confirmed by sync-batch. Please retry the synchronization.",
      );

      expect(syncMatchBatch).toHaveBeenCalledWith(sharedMatchId, homeTeamId);
      expect(countUnsyncedMatchTrackingEntities).toHaveBeenCalledWith(
        sharedMatchId,
        homeTeamId,
      );
      expect(apiClient.put).not.toHaveBeenCalled();
      expect(deleteMatchLocally).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
    });

    it.each([409, 403])(
      "should propagate a %i response while draining the sync queue without uploading the sync-batch or purging local data",
      async (status) => {
        const rejection = Object.assign(
          new Error(`Queued request rejected (${status})`),
          { status },
        );
        vi.mocked(processSyncQueue).mockRejectedValueOnce(rejection);

        await expect(finalizeFor(homeTeamId)).rejects.toBe(rejection);

        expect(syncMatchBatch).not.toHaveBeenCalled();
        expect(apiClient.put).not.toHaveBeenCalled();
        expect(deleteMatchLocally).not.toHaveBeenCalled();
        expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
      },
    );

    it.each([409, 403])(
      "should propagate a %i response from events/normalize without purging local data",
      async (status) => {
        const normalizeError = Object.assign(
          new Error(`Normalization rejected (${status})`),
          { status },
        );
        vi.mocked(apiClient.put)
          .mockResolvedValueOnce({})
          .mockRejectedValueOnce(normalizeError);

        await expect(finalizeFor(guestTeamId)).rejects.toBe(normalizeError);

        expect(apiClient.put).toHaveBeenNthCalledWith(
          2,
          `/Matches/${sharedMatchId}/teams/${guestTeamId}/events/normalize`,
        );
        expect(deleteMatchLocally).not.toHaveBeenCalled();
        expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
      },
    );

    it("should wait for an in-flight queue flush after locking the match and before auto-close and sync-batch", async () => {
      let wasLockedWhileWaiting = false;
      vi.mocked(waitForActiveSyncRun).mockImplementationOnce(async () => {
        wasLockedWhileWaiting = matchLockService.isMatchLocked(sharedMatchId);
      });

      await finalizeFor(homeTeamId);

      expect(wasLockedWhileWaiting).toBe(true);
      const waitOrder = vi.mocked(waitForActiveSyncRun).mock
        .invocationCallOrder[0];
      expect(waitOrder).toBeLessThan(
        vi.mocked(db.timeanchors.where).mock.invocationCallOrder[0],
      );
      expect(waitOrder).toBeLessThan(
        vi.mocked(syncMatchBatch).mock.invocationCallOrder[0],
      );
    });

    it("should not start auto-close or sync-batch until the in-flight queue flush settles", async () => {
      let settleFlush: () => void = () => {};
      vi.mocked(waitForActiveSyncRun).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            settleFlush = resolve;
          }),
      );

      const finalization = finalizeFor(homeTeamId);
      await vi.waitFor(() => {
        expect(waitForActiveSyncRun).toHaveBeenCalledTimes(1);
      });

      expect(db.timeanchors.where).not.toHaveBeenCalled();
      expect(syncMatchBatch).not.toHaveBeenCalled();
      expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(true);

      settleFlush();
      await finalization;

      expect(syncMatchBatch).toHaveBeenCalledWith(sharedMatchId, homeTeamId);
      expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
    });

    it.each([409, 403])(
      "should abort finalization when the queue flush is rejected with %i and keep local data",
      async (status) => {
        const queueRejection = Object.assign(
          new Error(`Queued anchor rejected (${status})`),
          { status },
        );
        vi.mocked(processSyncQueue).mockRejectedValueOnce(queueRejection);

        await expect(finalizeFor(homeTeamId)).rejects.toBe(queueRejection);

        expect(processSyncQueue).toHaveBeenCalledWith(sharedMatchId, {
          abortOnConflictOrForbidden: true,
        });
        expect(apiClient.put).not.toHaveBeenCalled();
        expect(deleteMatchLocally).not.toHaveBeenCalled();
        expect(matchLockService.isMatchLocked(sharedMatchId)).toBe(false);
      },
    );
  });
});
