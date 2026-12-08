import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  processSyncQueue,
  syncMatchBatch,
  markEntitiesSynced,
  resolveAnchorBatchTeamKey,
  SyncQueueAbortError,
  waitForActiveSyncRun,
} from "../../services/syncService";
import { db, type TimeAnchor } from "../../db/ttaDatabase";
import { apiClient } from "../../api/client";
import { matchLockService } from "../../services/matchLockService";

vi.mock("../../api/client", () => ({
  apiClient: {
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../../db/ttaDatabase", () => ({
  db: {
    transaction: vi.fn((...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb() as unknown as ReturnType<typeof db.transaction>;
    }),
    matches: {
      get: vi.fn().mockResolvedValue(undefined),
    },
    matchlineups: {
      get: vi.fn().mockResolvedValue(undefined),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    },
    playerrosters: {
      get: vi.fn().mockResolvedValue(undefined),
    },
    syncQueue: {
      orderBy: vi.fn(),
      delete: vi.fn(),
      toArray: vi.fn().mockResolvedValue([]),
    },
    playerpresences: {
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            modify: vi.fn(),
          }),
        }),
        anyOf: vi.fn().mockReturnValue({
          modify: vi.fn(),
        }),
      }),
    },
    gameevents: {
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            modify: vi.fn(),
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }),
        anyOf: vi.fn().mockReturnValue({
          modify: vi.fn(),
        }),
      }),
    },
    timeanchors: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            modify: vi.fn(),
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }),
        anyOf: vi.fn().mockReturnValue({
          modify: vi.fn(),
        }),
      }),
    },
  },
}));

describe("Sync Engine Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.matches.get).mockReset().mockResolvedValue(undefined);
    vi.mocked(db.matchlineups.get).mockReset().mockResolvedValue(undefined);
    vi.mocked(db.playerrosters.get).mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("processes multi-item queue in FIFO order (POST, PUT, DELETE) and deletes synced items", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "e1", isLeadToGoal: true }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/presence/initialize",
        payload: JSON.stringify({
          periodNumber: 1,
          timeIn: "2026-08-07T10:00:00.000Z",
          presenceItems: [{ id: "p1", matchLineupId: "lineup-1" }],
        }),
      },
      {
        id: 3,
        actionType: "DELETE",
        endpoint: "/Matches/m1/events/e1",
        payload: JSON.stringify({}),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const callOrder: string[] = [];
    vi.mocked(apiClient.post).mockImplementation(async () => {
      callOrder.push("POST");
      return { status: 201 };
    });
    vi.mocked(apiClient.delete).mockImplementation(async () => {
      callOrder.push("DELETE");
      return { status: 200 };
    });

    const mockModify = vi.fn();
    const mockFilter = vi.fn().mockReturnValue({ modify: mockModify });
    const mockEquals = vi.fn().mockReturnValue({ filter: mockFilter });
    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: mockEquals,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const processed = await processSyncQueue();

    expect(db.syncQueue.orderBy).toHaveBeenCalledWith("id");
    expect(callOrder).toEqual(["POST", "POST", "DELETE"]);
    expect(processed).toBe(3);
    expect(db.syncQueue.delete).toHaveBeenCalledTimes(3);
  });

  it("batches consecutive POST requests for the same batchable endpoint into a single HTTP request", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", periodNumber: 1, type: 0 }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-2", periodNumber: 1, type: 1 }]),
      },
      {
        id: 3,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-3", periodNumber: 1, type: 2 }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(3);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/anchors",
      [
        { id: "anchor-1", periodNumber: 1, type: 0 },
        { id: "anchor-2", periodNumber: 1, type: 1 },
        { id: "anchor-3", periodNumber: 1, type: 2 },
      ],
      { headers: { "X-Idempotency-Key": "sync-batch-1-2-3" } },
    );

    expect(db.timeanchors.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith([
      "anchor-1",
      "anchor-2",
      "anchor-3",
    ]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });

    expect(db.syncQueue.delete).toHaveBeenCalledTimes(3);
    expect(db.syncQueue.delete).toHaveBeenNthCalledWith(1, 1);
    expect(db.syncQueue.delete).toHaveBeenNthCalledWith(2, 2);
    expect(db.syncQueue.delete).toHaveBeenNthCalledWith(3, 3);
  });

  it("never merges consecutive POST /anchors queue items that belong to different teams", async () => {
    const anchorItem = (id: number, anchorId: string, teamId: string) => ({
      id,
      actionType: "POST",
      endpoint: "/Matches/m-dual/anchors",
      payload: JSON.stringify([
        { id: anchorId, teamId, periodNumber: 1, type: 0 },
      ]),
    });
    const mockItems = [
      anchorItem(1, "home-a1", "team-home"),
      anchorItem(2, "home-a2", "team-home"),
      anchorItem(3, "guest-a1", "team-guest"),
      anchorItem(4, "guest-a2", "team-guest"),
      anchorItem(5, "home-a3", "team-home"),
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);
    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: vi.fn().mockReturnValue({ modify: vi.fn() }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(5);
    const postedTeamGroups = vi
      .mocked(apiClient.post)
      .mock.calls.map(([, body]) =>
        (body as Array<{ id: string; teamId: string }>).map((a) => a.teamId),
      );
    expect(postedTeamGroups).toEqual([
      ["team-home", "team-home"],
      ["team-guest", "team-guest"],
      ["team-home"],
    ]);
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/Matches/m-dual/anchors",
      [
        { id: "guest-a1", teamId: "team-guest", periodNumber: 1, type: 0 },
        { id: "guest-a2", teamId: "team-guest", periodNumber: 1, type: 0 },
      ],
      { headers: { "X-Idempotency-Key": "sync-batch-3-4" } },
    );
  });

  it("does not merge a POST /anchors queue item with mixed team payload into an adjacent batch", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-dual/anchors",
        payload: JSON.stringify([
          { id: "a1", teamId: "team-home", periodNumber: 1, type: 0 },
          { id: "a2", teamId: "team-guest", periodNumber: 1, type: 0 },
        ]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m-dual/anchors",
        payload: JSON.stringify([
          { id: "a3", teamId: "team-home", periodNumber: 1, type: 1 },
        ]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);
    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: vi.fn().mockReturnValue({ modify: vi.fn() }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    await processSyncQueue();

    expect(apiClient.post).toHaveBeenCalledTimes(2);
  });

  it("purges batch items from syncQueue and marks local entities as terminal (isSynced: -1) in a Dexie transaction when response status is unrecoverable 4xx (400, 403, 404, 409, 410)", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "orphan-event-1" }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "orphan-event-2" }]),
      },
      {
        id: 3,
        actionType: "POST",
        endpoint: "/Matches/m2/teams/t1/events",
        payload: JSON.stringify([{ id: "valid-event-3" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ status: 201 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "Unrecoverable sync error (404) for endpoint /Matches/m1/teams/t1/events. Purging batch from syncQueue.",
    );
    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      expect.any(Array),
      expect.any(Function),
    );
    expect(db.gameevents.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith([
      "orphan-event-1",
      "orphan-event-2",
    ]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: -1 });

    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(2);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(3);

    consoleWarnSpy.mockRestore();
  });

  it("purges batch items and marks entities terminal (isSynced: -1) when apiClient throws an error object with an unrecoverable 4xx status code", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1" }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-2" }]),
      },
      {
        id: 3,
        actionType: "POST",
        endpoint: "/Matches/m2/anchors",
        payload: JSON.stringify([{ id: "anchor-3" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    vi.mocked(apiClient.post)
      .mockRejectedValueOnce({ status: 403 })
      .mockResolvedValueOnce({ status: 200 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(mockAnyOf).toHaveBeenCalledWith(["anchor-1", "anchor-2"]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: -1 });

    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(2);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(3);

    consoleWarnSpy.mockRestore();
  });

  describe("abortOnConflictOrForbidden option", () => {
    const queuedAnchorItems = [
      {
        id: 11,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([
          { id: "anchor-guest-1", teamId: "team-guest" },
        ]),
      },
      {
        id: 12,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-home-1", teamId: "team-home" }]),
      },
    ];

    const arrangeQueue = () => {
      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(queuedAnchorItems),
      } as unknown as ReturnType<typeof db.syncQueue.orderBy>);
      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
      vi.mocked(db.timeanchors.where).mockReturnValue({
        anyOf: mockAnyOf,
      } as unknown as ReturnType<typeof db.timeanchors.where>);
      return { mockModify, mockAnyOf };
    };

    it.each([403, 409])(
      "rethrows a rejected %i and keeps the queue item and anchor unsynced",
      async (status) => {
        const { mockModify } = arrangeQueue();
        const rejection = { status, message: "Rejected by server" };
        vi.mocked(apiClient.post).mockRejectedValueOnce(rejection);

        await expect(
          processSyncQueue("m1", { abortOnConflictOrForbidden: true }),
        ).rejects.toBe(rejection);

        expect(apiClient.post).toHaveBeenCalledTimes(1);
        expect(mockModify).not.toHaveBeenCalled();
        expect(db.syncQueue.delete).not.toHaveBeenCalled();
      },
    );

    it.each([403, 409])(
      "throws SyncQueueAbortError for a resolved %i and keeps the queue item and anchor unsynced",
      async (status) => {
        const { mockModify } = arrangeQueue();
        vi.mocked(apiClient.post).mockResolvedValueOnce({ status });

        const flush = processSyncQueue("m1", {
          abortOnConflictOrForbidden: true,
        });

        await expect(flush).rejects.toBeInstanceOf(SyncQueueAbortError);
        await expect(flush).rejects.toMatchObject({ status });
        expect(apiClient.post).toHaveBeenCalledTimes(1);
        expect(mockModify).not.toHaveBeenCalled();
        expect(db.syncQueue.delete).not.toHaveBeenCalled();
      },
    );

    it("releases the sync lock after an abort so later flushes can run", async () => {
      arrangeQueue();
      vi.mocked(apiClient.post).mockRejectedValueOnce({ status: 409 });

      await expect(
        processSyncQueue("m1", { abortOnConflictOrForbidden: true }),
      ).rejects.toEqual({ status: 409 });

      vi.mocked(apiClient.post).mockResolvedValue({ status: 200 });
      await expect(processSyncQueue("m1")).resolves.toBeGreaterThan(0);
    });

    describe("overlapping background flush during finalization", () => {
      afterEach(() => {
        matchLockService.clearAllMatchLocks();
      });

      const deferBackgroundResponse = () => {
        let settle: (outcome: { status: number }) => void = () => {};
        vi.mocked(apiClient.post).mockImplementationOnce(
          () =>
            new Promise<never>((_resolve, reject) => {
              settle = reject;
            }),
        );
        return (outcome: { status: number }) => settle(outcome);
      };

      it.each([403, 409])(
        "keeps a delayed background %i queued and lets the finalization flush observe it",
        async (status) => {
          const { mockModify } = arrangeQueue();
          const consoleWarnSpy = vi
            .spyOn(console, "warn")
            .mockImplementation(() => {});
          const rejectBackground = deferBackgroundResponse();

          const backgroundFlush = processSyncQueue("m1");
          await vi.waitFor(() => {
            expect(apiClient.post).toHaveBeenCalledTimes(1);
          });

          matchLockService.lockMatchForFinalization("m1");
          const finalizationRejection = { status, message: "Rejected again" };
          vi.mocked(apiClient.post).mockRejectedValueOnce(
            finalizationRejection,
          );
          const finalizationFlush = processSyncQueue("m1", {
            abortOnConflictOrForbidden: true,
          });

          rejectBackground({ status });

          await expect(backgroundFlush).resolves.toBe(0);
          await expect(finalizationFlush).rejects.toBe(finalizationRejection);
          expect(apiClient.post).toHaveBeenCalledTimes(2);
          expect(mockModify).not.toHaveBeenCalled();
          expect(db.syncQueue.delete).not.toHaveBeenCalled();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            "Sync rejected for endpoint /Matches/m1/anchors while its match is being finalized. Keeping the batch queued.",
          );
          consoleWarnSpy.mockRestore();
        },
      );

      it("waits for an in-flight background flush before running the finalization pass", async () => {
        arrangeQueue();
        let resolveBackground: (value: { status: number }) => void = () => {};
        vi.mocked(apiClient.post).mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveBackground = resolve;
            }),
        );

        const backgroundFlush = processSyncQueue("m1");
        await vi.waitFor(() => {
          expect(apiClient.post).toHaveBeenCalledTimes(1);
        });

        let finalizationSettled = false;
        vi.mocked(apiClient.post).mockResolvedValue({ status: 200 });
        const finalizationFlush = processSyncQueue("m1", {
          abortOnConflictOrForbidden: true,
        }).finally(() => {
          finalizationSettled = true;
        });

        await Promise.resolve();
        expect(finalizationSettled).toBe(false);

        resolveBackground({ status: 200 });
        await backgroundFlush;
        await expect(finalizationFlush).resolves.toBeGreaterThan(0);
        expect(apiClient.post).toHaveBeenCalledTimes(4);
      });

      const PURGE_ABORTED_WARNING =
        "Sync purge aborted for endpoint /Matches/m1/anchors because its match is being finalized. Keeping the batch queued.";

      it.each([403, 409])(
        "rolls back a paused %i purge when finalization locks the match before it resumes",
        async (status) => {
          const { mockModify } = arrangeQueue();
          const consoleWarnSpy = vi
            .spyOn(console, "warn")
            .mockImplementation(() => {});
          let resumePurge: () => void = () => {};
          const purgeGate = new Promise<void>((resolve) => {
            resumePurge = resolve;
          });
          vi.mocked(db.transaction).mockImplementationOnce((async (
            ...args: unknown[]
          ) => {
            await purgeGate;
            const performPurge = args[args.length - 1] as () => Promise<void>;
            return performPurge();
          }) as unknown as typeof db.transaction);
          vi.mocked(apiClient.post).mockRejectedValueOnce({ status });

          const backgroundFlush = processSyncQueue("m1");
          await vi.waitFor(() => {
            expect(db.transaction).toHaveBeenCalledTimes(1);
          });

          matchLockService.lockMatchForFinalization("m1");
          const finalizationRejection = { status, message: "Rejected again" };
          vi.mocked(apiClient.post).mockRejectedValueOnce(
            finalizationRejection,
          );
          const finalizationFlush = waitForActiveSyncRun().then(() =>
            processSyncQueue("m1", { abortOnConflictOrForbidden: true }),
          );

          resumePurge();

          await expect(backgroundFlush).resolves.toBe(0);
          await expect(finalizationFlush).rejects.toBe(finalizationRejection);
          expect(apiClient.post).toHaveBeenCalledTimes(2);
          expect(mockModify).not.toHaveBeenCalled();
          expect(db.syncQueue.delete).not.toHaveBeenCalled();
          expect(consoleWarnSpy).toHaveBeenCalledWith(PURGE_ABORTED_WARNING);
          consoleWarnSpy.mockRestore();
        },
      );

      it("reverts terminal marks in the non-transactional fallback when finalization locks the match mid-purge", async () => {
        const { mockModify } = arrangeQueue();
        const consoleWarnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => {});
        mockModify.mockImplementationOnce(() => {
          matchLockService.lockMatchForFinalization("m1");
        });
        vi.mocked(apiClient.post).mockRejectedValueOnce({ status: 409 });
        const originalTransaction = db.transaction;
        Object.assign(db, { transaction: undefined });

        try {
          await expect(processSyncQueue("m1")).resolves.toBe(0);
        } finally {
          Object.assign(db, { transaction: originalTransaction });
        }

        expect(mockModify).toHaveBeenNthCalledWith(1, { isSynced: -1 });
        expect(mockModify).toHaveBeenNthCalledWith(2, { isSynced: 0 });
        expect(db.syncQueue.delete).not.toHaveBeenCalled();
        expect(consoleWarnSpy).toHaveBeenCalledWith(PURGE_ABORTED_WARNING);
        consoleWarnSpy.mockRestore();
      });

      it("runs concurrent opt-in flushes one after another while a default caller still returns 0 when busy", async () => {
        arrangeQueue();
        const timeline: string[] = [];
        let resolveBackground: (value: { status: number }) => void = () => {};
        vi.mocked(apiClient.post).mockImplementationOnce(() => {
          timeline.push("post");
          return new Promise((resolve) => {
            resolveBackground = resolve;
          });
        });

        const backgroundFlush = processSyncQueue("m1");
        await vi.waitFor(() => {
          expect(apiClient.post).toHaveBeenCalledTimes(1);
        });

        vi.mocked(apiClient.post).mockImplementation(async () => {
          timeline.push("post");
          return { status: 200 };
        });
        const firstOptIn = processSyncQueue("m1", {
          abortOnConflictOrForbidden: true,
        }).then((count) => {
          timeline.push("first-done");
          return count;
        });
        const secondOptIn = processSyncQueue("m1", {
          abortOnConflictOrForbidden: true,
        }).then((count) => {
          timeline.push("second-done");
          return count;
        });

        await expect(processSyncQueue("m1")).resolves.toBe(0);
        expect(apiClient.post).toHaveBeenCalledTimes(1);

        resolveBackground({ status: 200 });

        await expect(backgroundFlush).resolves.toBe(2);
        await expect(firstOptIn).resolves.toBe(2);
        await expect(secondOptIn).resolves.toBe(2);
        expect(timeline).toEqual([
          "post",
          "post",
          "post",
          "post",
          "first-done",
          "post",
          "post",
          "second-done",
        ]);
      });

      it("still purges a background 403 for a match that is not being finalized", async () => {
        const { mockModify } = arrangeQueue();
        const consoleWarnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => {});
        matchLockService.lockMatchForFinalization("another-match");
        vi.mocked(apiClient.post)
          .mockRejectedValueOnce({ status: 403 })
          .mockResolvedValueOnce({ status: 200 });

        await processSyncQueue("m1");

        expect(mockModify).toHaveBeenCalledWith({ isSynced: -1 });
        expect(db.syncQueue.delete).toHaveBeenCalledWith(11);
        consoleWarnSpy.mockRestore();
      });
    });

    it("still purges non-conflict unrecoverable statuses when the option is enabled", async () => {
      const { mockModify } = arrangeQueue();
      const consoleWarnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      vi.mocked(apiClient.post)
        .mockResolvedValueOnce({ status: 404 })
        .mockResolvedValueOnce({ status: 200 });

      await processSyncQueue("m1", { abortOnConflictOrForbidden: true });

      expect(mockModify).toHaveBeenCalledWith({ isSynced: -1 });
      expect(db.syncQueue.delete).toHaveBeenCalledWith(11);
      consoleWarnSpy.mockRestore();
    });
  });

  it("halts queue execution and retains items in syncQueue when response status is 401 or 500", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 0 }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m2/anchors",
        payload: JSON.stringify([{ id: "anchor-2", type: 0 }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 401 });

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(db.syncQueue.delete).not.toHaveBeenCalled();
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

  it("does not batch items when endpoints differ", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 0 }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "event-1", isLeadToGoal: true }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(apiClient.post).toHaveBeenNthCalledWith(
      1,
      "/Matches/m1/anchors",
      [{ id: "anchor-1", type: 0 }],
      { headers: { "X-Idempotency-Key": "sync-batch-1" } },
    );
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/Matches/m1/teams/t1/events",
      [{ id: "event-1", isLeadToGoal: true }],
      { headers: { "X-Idempotency-Key": "sync-batch-2" } },
    );
  });

  it("does not batch items when actionTypes differ for the same endpoint", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 0 }]),
      },
      {
        id: 2,
        actionType: "PUT",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 1 }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(apiClient.put).mockResolvedValue({ status: 200 });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/anchors",
      [{ id: "anchor-1", type: 0 }],
      { headers: { "X-Idempotency-Key": "sync-batch-1" } },
    );
    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(apiClient.put).toHaveBeenCalledWith(
      "/Matches/m1/anchors",
      [{ id: "anchor-1", type: 1 }],
      { headers: { "X-Idempotency-Key": "sync-batch-2" } },
    );
  });

  it("attaches X-Idempotency-Key header and supports safe retry when finalization fails", async () => {
    const mockItems = [
      {
        id: 101,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([
          { id: "anchor-retry-1", periodNumber: 1, type: 0 },
        ]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(db.syncQueue.delete).mockRejectedValueOnce(
      new Error("IndexedDB Finalization Write Error"),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const processedRun1 = await processSyncQueue();

    expect(processedRun1).toBe(0);
    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      expect.any(Array),
      expect.any(Function),
    );
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/anchors",
      [{ id: "anchor-retry-1", periodNumber: 1, type: 0 }],
      { headers: { "X-Idempotency-Key": "sync-batch-101" } },
    );

    vi.mocked(db.syncQueue.delete).mockResolvedValueOnce(undefined);
    const processedRun2 = await processSyncQueue();

    expect(processedRun2).toBe(1);
    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/Matches/m1/anchors",
      [{ id: "anchor-retry-1", periodNumber: 1, type: 0 }],
      { headers: { "X-Idempotency-Key": "sync-batch-101" } },
    );

    consoleSpy.mockRestore();
  });

  it("successfully processes and deletes sync items when server returns 204 No Content or unwrapped response", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-204", type: 0 }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([
          { id: "event-unwrapped", isLeadToGoal: false },
        ]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({ status: 204 })
      .mockResolvedValueOnce(undefined as unknown as { status?: number });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(db.syncQueue.delete).toHaveBeenCalledTimes(2);
  });

  it("retains items in syncQueue and halts execution when batched HTTP request fails with 500 error", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 0 }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-2", type: 1 }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockRejectedValue(new Error("Network Error"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(db.syncQueue.delete).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it("halts execution and retains queue items when local Dexie finalization transaction fails", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([
          { id: "anchor-retry-1", periodNumber: 1, type: 0 },
        ]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.syncQueue.delete).mockRejectedValueOnce(
      new Error("IndexedDB Finalization Write Error"),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      expect.any(Array),
      expect.any(Function),
    );
    expect(db.timeanchors.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith(["anchor-retry-1"]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);

    consoleSpy.mockRestore();
  });

  it("halts queue processing and logs error on unsupported actionType", async () => {
    const mockItems = [
      {
        id: 10,
        actionType: "PATCH",
        endpoint: "/Matches/m1/events",
        payload: JSON.stringify({}),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(db.syncQueue.delete).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it("handles initialization payload with presenceItems array", async () => {
    const mockItems = [
      {
        id: 4,
        actionType: "POST",
        endpoint: "/Matches/m1/presence/initialize",
        payload: JSON.stringify({
          periodNumber: 1,
          timeIn: "2026-08-07T10:00:00.000Z",
          presenceItems: [
            { id: "pres-1", matchLineupId: "lineup-1" },
            { id: "pres-2", matchLineupId: "lineup-2" },
          ],
        }),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    type PresenceFilterFn = (p: {
      id: string;
      matchLineupId: string;
      timeIn: number | null;
      timeOut: number | null;
    }) => boolean;

    let filterPredicate: PresenceFilterFn | undefined;
    const mockModify = vi.fn();
    const mockFilter = vi.fn().mockImplementation((fn: PresenceFilterFn) => {
      filterPredicate = fn;
      return { modify: mockModify };
    });

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({ filter: mockFilter }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await processSyncQueue();

    expect(apiClient.post).toHaveBeenCalled();
    expect(filterPredicate).toBeDefined();
    if (filterPredicate) {
      expect(
        filterPredicate({
          id: "pres-1",
          matchLineupId: "lineup-1",
          timeIn: 10,
          timeOut: null,
        }),
      ).toBe(true);
      expect(
        filterPredicate({
          id: "pres-2",
          matchLineupId: "lineup-2",
          timeIn: 10,
          timeOut: null,
        }),
      ).toBe(true);
      expect(
        filterPredicate({
          id: "pres-earlier-closed",
          matchLineupId: "lineup-1",
          timeIn: 5,
          timeOut: 8,
        }),
      ).toBe(false);
      expect(
        filterPredicate({
          id: "pres-other",
          matchLineupId: "other-lineup",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(false);
    }
  });

  it("handles substitution payload matching SubstitutePlayerRequest DTO with incomingPresenceId and substitutionTime", async () => {
    const mockItems = [
      {
        id: 5,
        actionType: "POST",
        endpoint: "/Matches/m1/substitutions",
        payload: JSON.stringify({
          periodNumber: 1,
          playerOutLineupId: "lineup-out",
          playerInLineupId: "lineup-in",
          incomingPresenceId: "pres-new-123",
          substitutionTime: "2026-08-07T11:36:30.493Z",
        }),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    type PresenceFilterFn = (p: {
      matchLineupId: string;
      timeIn: number | null;
      timeOut: number | null;
    }) => boolean;

    let filterPredicate: PresenceFilterFn | undefined;
    const mockModify = vi.fn();
    const mockFilter = vi.fn().mockImplementation((fn: PresenceFilterFn) => {
      filterPredicate = fn;
      return { modify: mockModify };
    });

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({ filter: mockFilter }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await processSyncQueue();

    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/substitutions",
      {
        periodNumber: 1,
        playerOutLineupId: "lineup-out",
        playerInLineupId: "lineup-in",
        incomingPresenceId: "pres-new-123",
        substitutionTime: "2026-08-07T11:36:30.493Z",
      },
      { headers: { "X-Idempotency-Key": "sync-batch-5" } },
    );

    expect(filterPredicate).toBeDefined();
    if (filterPredicate) {
      expect(
        filterPredicate({
          matchLineupId: "lineup-out",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(true);
      expect(
        filterPredicate({
          matchLineupId: "lineup-in",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(true);
      expect(
        filterPredicate({
          matchLineupId: "other-lineup",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(false);
    }
  });

  it("updates gameevents to isSynced = 1 when event sync item is processed", async () => {
    const mockItems = [
      {
        id: 6,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "event-1", isLeadToGoal: true }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    await processSyncQueue();

    expect(db.gameevents.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith(["event-1"]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });
  });

  it("updates timeanchors to isSynced = 1 when anchor sync item is processed", async () => {
    const mockItems = [
      {
        id: 7,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "anchor-1", type: 0 }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    await processSyncQueue();

    expect(db.timeanchors.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith(["anchor-1"]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });
  });

  it("does not trigger processSyncQueue automatically when window online event fires", () => {
    const orderBySpy = vi.spyOn(db.syncQueue, "orderBy");
    window.dispatchEvent(new Event("online"));
    expect(orderBySpy).not.toHaveBeenCalled();
  });

  it("should normalize outdated teamId in sync endpoint using active match record", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: "m-123",
      trackedTeamId: "correct-team-456",
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m-123/teams/wrong-default-team/events",
          payload: JSON.stringify([{ id: "e-1" }]),
        },
      ]),
    } as never);

    await processSyncQueue();

    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m-123/teams/correct-team-456/events",
      [{ id: "e-1" }],
      { headers: { "X-Idempotency-Key": "sync-batch-1" } },
    );
  });

  it("does not batch events belonging to different teams and sends separate requests to resolved endpoints", async () => {
    vi.mocked(db.matchlineups.get).mockImplementation((async (id: string) => {
      if (id === "lineup-home") return { playerRosterId: "roster-home" };
      if (id === "lineup-guest") return { playerRosterId: "roster-guest" };
      return undefined;
    }) as never);

    vi.mocked(db.playerrosters.get).mockImplementation((async (id: string) => {
      if (id === "roster-home") return { teamId: "team-home" };
      if (id === "roster-guest") return { teamId: "team-guest" };
      return undefined;
    }) as never);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([{ id: "e1", matchLineupId: "lineup-home" }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([{ id: "e2", matchLineupId: "lineup-guest" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(apiClient.post).toHaveBeenNthCalledWith(
      1,
      "/Matches/m1/teams/team-home/events",
      [{ id: "e1", matchLineupId: "lineup-home" }],
      { headers: { "X-Idempotency-Key": "sync-batch-1" } },
    );
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/Matches/m1/teams/team-guest/events",
      [{ id: "e2", matchLineupId: "lineup-guest" }],
      { headers: { "X-Idempotency-Key": "sync-batch-2" } },
    );
  });

  it("should preserve queued homeTeamId endpoint when explicit trackedTeamId/selectedTeamId are absent and queued team matches homeTeamId", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "m-123",
      homeTeamId: "team-home-111",
      guestTeamId: "team-guest-222",
    } as never);

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m-123/teams/team-home-111/events",
          payload: JSON.stringify([{ id: "e-1" }]),
        },
      ]),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValueOnce({ status: 201 });

    await processSyncQueue();

    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m-123/teams/team-home-111/events",
      [{ id: "e-1" }],
      { headers: { "X-Idempotency-Key": "sync-batch-1" } },
    );
  });

  it("halts queue processing and logs error when syncQueue item contains invalid JSON payload", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: "INVALID_JSON_PAYLOAD",
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Invalid JSON payload in syncQueue item 1",
    );
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(db.syncQueue.delete).not.toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });

  it("handles presence payload containing playerLineupIds array in markEntitiesSynced", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/presence/bulk",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-p1", "lineup-p2"],
        }),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    type PresenceFilterFn = (p: {
      matchLineupId: string;
      timeIn: number | null;
      timeOut: number | null;
    }) => boolean;

    let filterPredicate: PresenceFilterFn | undefined;
    const mockModify = vi.fn();
    const mockFilter = vi.fn().mockImplementation((fn: PresenceFilterFn) => {
      filterPredicate = fn;
      return { modify: mockModify };
    });

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({ filter: mockFilter }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(filterPredicate).toBeDefined();
    if (filterPredicate) {
      expect(
        filterPredicate({
          matchLineupId: "lineup-p1",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(true);
      expect(
        filterPredicate({
          matchLineupId: "other-lineup",
          timeIn: 10,
          timeOut: 20,
        }),
      ).toBe(false);
    }
  });

  it("returns 0 immediately and skips sync processing when navigator is offline", async () => {
    vi.stubGlobal("navigator", { onLine: false });

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(db.syncQueue.orderBy).not.toHaveBeenCalled();
  });

  it("falls back to original endpoint, logs warning, and processes queue when normalizeTeamEndpoint encounters database error", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    vi.mocked(db.matches.get).mockResolvedValue(undefined);
    vi.mocked(db.matchlineups.get).mockRejectedValue(
      new Error("IndexedDB read failure"),
    );

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/fallback-team/events",
        payload: JSON.stringify([{ id: "e1", matchLineupId: "lineup-err" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "Failed to normalize teamId in sync endpoint, falling back to match trackedTeamId or original endpoint:",
      expect.any(Error),
    );
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/teams/fallback-team/events",
      [{ id: "e1", matchLineupId: "lineup-err" }],
      expect.any(Object),
    );

    consoleWarnSpy.mockRestore();
  });

  it("halts queue execution and logs error when purgeBatchFromSyncQueue rejects during unrecoverable error handling", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/t1/events",
        payload: JSON.stringify([{ id: "orphan-1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    vi.mocked(apiClient.post).mockResolvedValueOnce({ status: 404 });
    vi.mocked(db.transaction).mockImplementationOnce(() => {
      throw new Error("Dexie purge write failure");
    });

    const processed = await processSyncQueue();

    expect(processed).toBe(0);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to purge unrecoverable batch for endpoint /Matches/m1/teams/t1/events:",
      expect.any(Error),
    );

    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it("preserves exact teamId in DELETE /catch endpoint and skips trackedTeamId fallback", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: "m-123",
      trackedTeamId: "different-tracked-team-789",
    } as never);

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        {
          id: 1,
          actionType: "DELETE",
          endpoint: "/Matches/m-123/teams/original-caught-team-456/catch",
          payload: "{}",
        },
      ]),
    } as never);

    vi.mocked(apiClient.delete).mockResolvedValueOnce({ status: 200 });

    await processSyncQueue();

    expect(apiClient.delete).toHaveBeenCalledWith(
      "/Matches/m-123/teams/original-caught-team-456/catch",
      expect.any(Object),
    );
  });

  it("extracts entity ID from single-entity endpoint path when payload does not contain id", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "DELETE",
        endpoint: "/Matches/m1/events/e-999",
        payload: "{}",
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.delete).mockResolvedValue({ status: 200 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(db.gameevents.where).toHaveBeenCalledWith("id");
    expect(mockAnyOf).toHaveBeenCalledWith(["e-999"]);
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });
  });

  it("falls back to original endpoint and continues queue processing when team-scoped event has unresolvable matchLineupId", async () => {
    vi.mocked(db.matchlineups.get).mockResolvedValue(undefined);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([
          { id: "e1", matchLineupId: "unresolvable-lineup-1" },
        ]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(2);
  });

  it("correctly extracts entity IDs using shared extractEntityIds logic for events and anchors", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors/batch",
        payload: JSON.stringify([{ id: "anchor-batch-item" }]),
      },
      {
        id: 2,
        actionType: "DELETE",
        endpoint: "/Matches/m1/events/e-path-id",
        payload: "{}",
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as unknown as ReturnType<typeof db.syncQueue.orderBy>);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(apiClient.delete).mockResolvedValue({ status: 200 });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);
    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(mockAnyOf).toHaveBeenCalledWith(["anchor-batch-item"]);
    expect(mockAnyOf).toHaveBeenCalledWith(["e-path-id"]);
  });

  it("uses selectedTeamId as fallback when trackedTeamId is missing on match record", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "m-fallback-1",
      selectedTeamId: "team-selected-777",
    } as never);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-fallback-1/teams/placeholder-team/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m-fallback-1/teams/team-selected-777/anchors",
      [{ id: "a1" }],
      expect.any(Object),
    );
  });

  it("caches matchlineup and match record lookups during a processSyncQueue run", async () => {
    vi.mocked(db.matchlineups.get).mockResolvedValue({
      playerRosterId: "roster-1",
    } as never);
    vi.mocked(db.playerrosters.get).mockResolvedValue({
      teamId: "team-tracked",
    } as never);

    const matchGetSpy = vi.spyOn(db.matches, "get").mockResolvedValue({
      id: "m-100",
      trackedTeamId: "team-tracked",
    } as never);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-100/teams/wrong-team/events",
        payload: JSON.stringify([{ id: "e1", matchLineupId: "lineup-1" }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m-100/teams/wrong-team/events",
        payload: JSON.stringify([{ id: "e2", matchLineupId: "lineup-1" }]),
      },
      {
        id: 3,
        actionType: "PUT",
        endpoint: "/Matches/m-100/teams/wrong-team/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
      {
        id: 4,
        actionType: "DELETE",
        endpoint: "/Matches/m-100/teams/wrong-team/catch",
        payload: "{}",
      },
      {
        id: 5,
        actionType: "POST",
        endpoint: "/Matches/m-100/teams/wrong-team/anchors",
        payload: JSON.stringify([{ id: "a2" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(apiClient.put).mockResolvedValue({ status: 200 });
    vi.mocked(apiClient.delete).mockResolvedValue({ status: 200 });

    const processed = await processSyncQueue();

    expect(processed).toBe(5);
    expect(db.matchlineups.get).toHaveBeenCalledTimes(1);
    expect(db.matchlineups.get).toHaveBeenCalledWith("lineup-1");
    expect(matchGetSpy).toHaveBeenCalledTimes(1);
    expect(matchGetSpy).toHaveBeenCalledWith("m-100");

    matchGetSpy.mockRestore();
  });

  it("caches null match records in matchRecordCache and avoids repeated DB lookups for non-existent matches during fallback resolution", async () => {
    const matchGetSpy = vi
      .spyOn(db.matches, "get")
      .mockResolvedValue(undefined);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-missing/teams/original-team/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
      {
        id: 2,
        actionType: "PUT",
        endpoint: "/Matches/m-missing/teams/original-team/anchors",
        payload: JSON.stringify([{ id: "a2" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(apiClient.put).mockResolvedValue({ status: 200 });

    const processed = await processSyncQueue();

    expect(processed).toBe(2);
    expect(matchGetSpy).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m-missing/teams/original-team/anchors",
      [{ id: "a1" }],
      expect.any(Object),
    );
    expect(apiClient.put).toHaveBeenCalledWith(
      "/Matches/m-missing/teams/original-team/anchors",
      [{ id: "a2" }],
      expect.any(Object),
    );

    matchGetSpy.mockRestore();
  });

  it("caches unresolvable lineup lookups in lineupTeamCache and avoids re-querying IndexedDB for the same lineup", async () => {
    const lineupGetSpy = vi
      .spyOn(db.matchlineups, "get")
      .mockResolvedValue(undefined);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([
          { id: "e1", matchLineupId: "missing-lineup" },
        ]),
      },
      {
        id: 2,
        actionType: "PUT",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([
          { id: "e2", matchLineupId: "missing-lineup" },
        ]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });
    vi.mocked(apiClient.put).mockResolvedValue({ status: 200 });

    await processSyncQueue();

    expect(lineupGetSpy).toHaveBeenCalledTimes(1);
    expect(lineupGetSpy).toHaveBeenCalledWith("missing-lineup");

    lineupGetSpy.mockRestore();
  });

  it("preserves original endpoint unchanged when match record exists but contains neither trackedTeamId nor selectedTeamId", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "m-no-teams",
      homeTeamId: "home-1",
      guestTeamId: "guest-2",
    } as never);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-no-teams/teams/original-team/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m-no-teams/teams/original-team/anchors",
      [{ id: "a1" }],
      expect.any(Object),
    );
  });

  it("handles team resolution when lineup exists but playerroster is missing or lacks teamId", async () => {
    vi.mocked(db.matchlineups.get).mockResolvedValue({
      playerRosterId: "roster-missing",
    } as never);
    vi.mocked(db.playerrosters.get).mockResolvedValue(undefined);

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([{ id: "e1", matchLineupId: "l1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/m1/teams/placeholder/events",
      [{ id: "e1", matchLineupId: "l1" }],
      expect.any(Object),
    );
  });

  it("handles event payload without matchLineupId property gracefully", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/teams/placeholder/events",
        payload: JSON.stringify([{ id: "e1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
  });

  it("executes non-transactional fallback in purgeBatchFromSyncQueue and finalizeBatchSync when db.transaction is undefined", async () => {
    const originalTx = db.transaction;
    (db as unknown as { transaction?: unknown }).transaction = undefined;

    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m1/anchors",
        payload: JSON.stringify([{ id: "a1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);

    db.transaction = originalTx;
  });

  it("handles malformed team endpoints in resolveFallbackTeamEndpoint", async () => {
    const mockItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/malformed-endpoint",
        payload: JSON.stringify([{ id: "a1" }]),
      },
    ];

    vi.mocked(db.syncQueue.orderBy).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockItems),
    } as never);

    vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

    const processed = await processSyncQueue();

    expect(processed).toBe(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/Matches/malformed-endpoint",
      [{ id: "a1" }],
      expect.any(Object),
    );
  });
});

describe("Direct Helper Unit Tests (markEntitiesSynced)", () => {
  it("returns early when endpoint is missing, or payload is null/undefined", async () => {
    await expect(markEntitiesSynced("", {})).resolves.toBeUndefined();
    await expect(
      markEntitiesSynced("/Matches/m1/events", null),
    ).resolves.toBeUndefined();
    await expect(
      markEntitiesSynced("/Matches/m1/events", undefined),
    ).resolves.toBeUndefined();
  });

  it("does nothing when endpoint matches no known sync entity routes", async () => {
    await expect(
      markEntitiesSynced("/Matches/m1/unsupported-route", { id: "1" }),
    ).resolves.toBeUndefined();
  });

  it("handles substitution payload with playerOutLineupId and playerInLineupId strings", async () => {
    const mockModify = vi.fn();
    const mockFilter = vi.fn().mockReturnValue({ modify: mockModify });
    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({ filter: mockFilter }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await markEntitiesSynced("/Matches/m1/substitutions", {
      periodNumber: 1,
      playerOutLineupId: "l-out",
      playerInLineupId: "l-in",
    });

    expect(db.playerpresences.where).toHaveBeenCalledWith("periodNumber");
    expect(mockModify).toHaveBeenCalledWith({ isSynced: 1 });
  });
});

describe("Batch Sync Service (syncMatchBatch)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws an error if matchId is empty or whitespace", async () => {
    await expect(syncMatchBatch("")).rejects.toThrow(
      "Match ID is required for batch synchronization.",
    );
    await expect(syncMatchBatch("   ")).rejects.toThrow(
      "Match ID is required for batch synchronization.",
    );
  });

  it("collects un-synced events, anchors, and presences, formats UTC ISO timestamps, and posts batch request without local metadata including shotLocationX and shotLocationY", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];
    const mockEvents = [
      {
        id: "e1",
        matchLineupId: "l1",
        eventDefinitionId: "def-1",
        periodNumber: 1,
        isLeadToGoal: false,
        isSynced: 0,
        eventTimestamp: "2026-10-05T12:00:00Z",
        shotLocationX: null,
        shotLocationY: null,
      },
    ];
    const mockAnchors = [
      {
        id: "a1",
        matchId: "m123",
        teamId: "team-home",
        periodNumber: 1,
        type: 0,
        isSynced: 0,
        timestamp: "2026-10-05T12:00:00Z",
      },
    ];
    const mockPresences = [
      {
        id: "p1",
        matchLineupId: "l1",
        periodNumber: 1,
        timeIn: "2026-10-05T12:00:00Z",
        timeOut: "2026-10-05T12:10:00Z",
        isSynced: 0,
      },
    ];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const mockFilterEvents = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockEvents),
    });
    vi.mocked(db.gameevents.filter).mockImplementation(
      mockFilterEvents as never,
    );

    const mockFilterAnchors = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockAnchors),
    });

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: mockFilterAnchors,
      }),
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockPresences),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(apiClient.post).mockResolvedValue({
      syncedEventIds: ["e1"],
      syncedAnchorIds: ["a1"],
      syncedPresenceIds: ["p1"],
    });

    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    vi.mocked(db.playerpresences.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    vi.mocked(db.syncQueue.toArray).mockResolvedValue([
      {
        id: 10,
        actionType: "POST",
        endpoint: "/Matches/m123/events",
        payload: JSON.stringify([{ id: "e1" }]),
      },
    ] as never);

    const result = await syncMatchBatch("m123");

    expect(apiClient.post).toHaveBeenCalledWith("/Matches/m123/sync-batch", {
      events: [
        {
          id: "e1",
          matchLineupId: "l1",
          eventDefinitionId: "def-1",
          periodNumber: 1,
          eventTimestamp: "2026-10-05T12:00:00.000Z",
          isLeadToGoal: false,
          locationX: null,
          locationY: null,
          shotLocationX: null,
          shotLocationY: null,
        },
      ],
      anchors: [
        {
          id: "a1",
          teamId: "team-home",
          periodNumber: 1,
          type: 0,
          timestamp: "2026-10-05T12:00:00.000Z",
        },
      ],
      presences: [
        {
          id: "p1",
          matchLineupId: "l1",
          periodNumber: 1,
          timeIn: "2026-10-05T12:00:00.000Z",
          timeOut: "2026-10-05T12:10:00.000Z",
        },
      ],
    });

    expect(result).toEqual({
      syncedEventIds: ["e1"],
      syncedAnchorIds: ["a1"],
      syncedPresenceIds: ["p1"],
    });
    expect(db.syncQueue.delete).toHaveBeenCalledWith(10);
  });

  it("includes spatial locationX, locationY, shotLocationX, and shotLocationY coordinates in batch request payload when present on events", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];
    const mockEvents = [
      {
        id: "e-spatial",
        matchLineupId: "l1",
        eventDefinitionId: "def-1",
        periodNumber: 1,
        isLeadToGoal: true,
        isSynced: 0,
        eventTimestamp: "2026-10-05T12:00:00Z",
        locationX: 45.5,
        locationY: 80.2,
        shotLocationX: 30.5,
        shotLocationY: 70.0,
      },
    ];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockEvents),
    } as unknown as ReturnType<typeof db.gameevents.filter>);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(apiClient.post).mockResolvedValue({
      syncedEventIds: ["e-spatial"],
    });

    await syncMatchBatch("m123");

    expect(apiClient.post).toHaveBeenCalledWith("/Matches/m123/sync-batch", {
      events: [
        {
          id: "e-spatial",
          matchLineupId: "l1",
          eventDefinitionId: "def-1",
          periodNumber: 1,
          eventTimestamp: "2026-10-05T12:00:00.000Z",
          isLeadToGoal: true,
          locationX: 45.5,
          locationY: 80.2,
          shotLocationX: 30.5,
          shotLocationY: 70.0,
        },
      ],
      anchors: [],
      presences: [],
    });
  });

  it("scopes un-synced anchors to (matchId, teamId) via the compound index when teamId is provided", async () => {
    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);
    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.gameevents.filter>);
    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    const guestAnchor = {
      id: "guest-a1",
      matchId: "m-dual",
      teamId: "team-guest",
      periodNumber: 2,
      type: 1,
      isSynced: 0,
      timestamp: "2026-10-05T13:00:00Z",
    };
    const anchorEquals = vi.fn().mockReturnValue({
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([guestAnchor]),
      }),
    });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: anchorEquals,
      anyOf: vi.fn().mockReturnValue({ modify: vi.fn() }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);
    vi.mocked(db.syncQueue.toArray).mockResolvedValue([] as never);
    vi.mocked(apiClient.post).mockResolvedValue({
      syncedAnchorIds: ["guest-a1"],
    });

    await syncMatchBatch(" m-dual ", "team-guest");

    expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
    expect(anchorEquals).toHaveBeenCalledWith(["m-dual", "team-guest"]);
    expect(apiClient.post).toHaveBeenCalledWith("/Matches/m-dual/sync-batch", {
      events: [],
      anchors: [
        {
          id: "guest-a1",
          teamId: "team-guest",
          periodNumber: 2,
          type: 1,
          timestamp: "2026-10-05T13:00:00.000Z",
        },
      ],
      presences: [],
    });
  });

  it("collects anchors for the whole match when teamId is omitted", async () => {
    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);
    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.gameevents.filter>);
    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);
    const anchorEquals = vi.fn().mockReturnValue({
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    });
    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: anchorEquals,
    } as unknown as ReturnType<typeof db.timeanchors.where>);
    vi.mocked(db.syncQueue.toArray).mockResolvedValue([] as never);
    vi.mocked(apiClient.post).mockResolvedValue({});

    await syncMatchBatch("m-dual");

    expect(db.timeanchors.where).toHaveBeenCalledWith("matchId");
    expect(anchorEquals).toHaveBeenCalledWith("m-dual");
  });

  it("handles wrapped API response { data: MatchSyncBatchResponse }", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];
    const mockEvents = [{ id: "e1", matchLineupId: "l1", isSynced: 0 }];
    const mockAnchors = [{ id: "a1", matchId: "m123", isSynced: 0 }];

    const mockModify = vi.fn();
    const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockEvents),
    } as unknown as ReturnType<typeof db.gameevents.filter>);

    vi.mocked(db.gameevents.where).mockReturnValue({
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.gameevents.where>);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockAnchors),
        }),
      }),
      anyOf: mockAnyOf,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        syncedEventIds: ["e1"],
        syncedAnchorIds: ["a1"],
        syncedPresenceIds: [],
      },
    });

    const result = await syncMatchBatch("m123");

    expect(result).toEqual({
      syncedEventIds: ["e1"],
      syncedAnchorIds: ["a1"],
      syncedPresenceIds: [],
    });
  });

  it("unpacks ValidationProblemDetails.errors and throws formatted validation error on 400 Bad Request during batch sync", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const error400 = {
      status: 400,
      problemDetails: {
        errors: {
          Events: ["Event timestamp is invalid."],
          Anchors: ["Anchor period does not match."],
        },
      },
    };

    vi.mocked(apiClient.post).mockRejectedValueOnce(error400);

    await expect(syncMatchBatch("m123")).rejects.toThrow(
      "Event timestamp is invalid.; Anchor period does not match.",
    );
  });

  it("re-throws generic non-400 errors or malformed 400 errors directly in postSyncBatch", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(apiClient.post).mockRejectedValueOnce({
      status: 500,
      message: "Internal Error",
    });

    await expect(syncMatchBatch("m123")).rejects.toEqual({
      status: 500,
      message: "Internal Error",
    });

    vi.mocked(apiClient.post).mockRejectedValueOnce({ status: 400, data: {} });

    await expect(syncMatchBatch("m123")).rejects.toEqual({
      status: 400,
      data: {},
    });
  });

  it.each([403, 409])(
    "rethrows a %i from sync-batch without marking anchors synced or deleting queue items",
    async (status) => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);
      const mockModify = vi.fn();
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([
              {
                id: "a-guest",
                matchId: "m123",
                teamId: "team-guest",
                periodNumber: 1,
                type: 0,
                isSynced: 0,
                timestamp: "2026-10-05T12:00:00Z",
              },
            ]),
          }),
        }),
        anyOf: vi.fn().mockReturnValue({ modify: mockModify }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);
      const rejection = { status, message: "Rejected by server" };
      vi.mocked(apiClient.post).mockRejectedValueOnce(rejection);

      await expect(syncMatchBatch("m123", "team-guest")).rejects.toBe(
        rejection,
      );

      expect(mockModify).not.toHaveBeenCalled();
      expect(db.syncQueue.delete).not.toHaveBeenCalled();
    },
  );

  it("preserves non-POST and unsynced POST queue items during syncMatchBatch cleanup", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(apiClient.post).mockResolvedValue({
      syncedEventIds: ["e1"],
      syncedAnchorIds: [],
      syncedPresenceIds: [],
    });

    const mockQueueItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m123/teams/t1/events",
        payload: JSON.stringify([{ id: "e1" }]),
      },
      {
        id: 2,
        actionType: "POST",
        endpoint: "/Matches/m123/teams/t1/events",
        payload: JSON.stringify([{ id: "e2-unsynced" }]),
      },
      {
        id: 3,
        actionType: "PUT",
        endpoint: "/Matches/m123/presence/terminate",
        payload: JSON.stringify({ periodNumber: 1 }),
      },
      {
        id: 4,
        actionType: "PUT",
        endpoint: "/Matches/m123/events/e1",
        payload: JSON.stringify({ id: "e1" }),
      },
    ];

    vi.mocked(db.syncQueue.toArray).mockResolvedValue(mockQueueItems as never);

    await syncMatchBatch("m123");

    expect(db.syncQueue.delete).toHaveBeenCalledTimes(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(2);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(3);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(4);
  });

  it("omits timeIn and timeOut from presence payload when stored presence missing time values", async () => {
    const mockLineups = [{ id: "l1", matchId: "m123" }];
    const mockPresences = [
      {
        id: "p1",
        matchLineupId: "l1",
        periodNumber: 1,
        timeIn: null,
        timeOut: null,
        isSynced: 0,
      },
    ];

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.gameevents.filter>);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockPresences),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(apiClient.post).mockResolvedValue({
      syncedPresenceIds: ["p1"],
    });

    await syncMatchBatch("m123");

    expect(apiClient.post).toHaveBeenCalledWith("/Matches/m123/sync-batch", {
      events: [],
      anchors: [],
      presences: [
        {
          id: "p1",
          matchLineupId: "l1",
          periodNumber: 1,
        },
      ],
    });
  });

  describe("Additional Sync Engine Coverage Tests", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(db.matches.get).mockReset().mockResolvedValue(undefined);
      vi.mocked(db.matchlineups.get).mockReset().mockResolvedValue(undefined);
      vi.mocked(db.playerrosters.get).mockReset().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: true,
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("prevents re-entrant sync queue processing when isSyncing is true", async () => {
      const mockItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m1/anchors",
          payload: JSON.stringify([{ id: "a1" }]),
        },
      ];

      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
      vi.mocked(db.timeanchors.where).mockReturnValue({
        anyOf: mockAnyOf,
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockImplementation(async () => {
          const reentrantPromise = processSyncQueue();
          await expect(reentrantPromise).resolves.toBe(0);
          return mockItems;
        }),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

      const processed = await processSyncQueue();
      expect(processed).toBe(1);
    });

    it("preserves original event and anchor timestamps without defaulting to current execution time", async () => {
      const mockLineups = [{ id: "l1", matchId: "m1" }];
      const mockEvents = [
        {
          id: "e1",
          matchLineupId: "l1",
          isSynced: 0,
          eventTimestamp: "2026-10-05T10:15:30.000Z",
        },
      ];
      const mockAnchors = [
        {
          id: "a1",
          matchId: "m1",
          isSynced: 0,
          timestamp: "2026-10-05T10:00:00.000Z",
        },
      ];

      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      vi.mocked(db.gameevents.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockEvents),
      } as never);

      vi.mocked(db.gameevents.where).mockReturnValue({
        anyOf: mockAnyOf,
      } as unknown as ReturnType<typeof db.gameevents.where>);

      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue(mockAnchors),
          }),
        }),
        anyOf: mockAnyOf,
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: ["e1"],
        syncedAnchorIds: ["a1"],
      });

      await syncMatchBatch("m1");

      expect(apiClient.post).toHaveBeenCalledWith(
        "/Matches/m1/sync-batch",
        expect.objectContaining({
          events: [
            expect.objectContaining({
              id: "e1",
              eventTimestamp: "2026-10-05T10:15:30.000Z",
            }),
          ],
          anchors: [
            expect.objectContaining({
              id: "a1",
              timestamp: "2026-10-05T10:00:00.000Z",
            }),
          ],
        }),
      );
    });

    it("cleanupBatchQueue ignores items without id, wrong actionType, or mismatched endpoint prefix", async () => {
      const mockLineups = [{ id: "l1", matchId: "m1" }];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: ["e1"],
      });

      const mockQueueItems = [
        {
          id: undefined,
          actionType: "POST",
          endpoint: "/Matches/m1/events",
          payload: JSON.stringify([{ id: "e1" }]),
        },
        {
          id: 2,
          actionType: "DELETE",
          endpoint: "/Matches/m1/events",
          payload: JSON.stringify([{ id: "e1" }]),
        },
        {
          id: 3,
          actionType: "POST",
          endpoint: "/Matches/other-match/events",
          payload: JSON.stringify([{ id: "e1" }]),
        },
        {
          id: 4,
          actionType: "POST",
          endpoint: "/Matches/m1/events",
          payload: "invalid-json",
        },
        {
          id: 5,
          actionType: "POST",
          endpoint: "/Matches/m1/other",
          payload: JSON.stringify({ id: "e1" }),
        },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await syncMatchBatch("m1");

      expect(db.syncQueue.delete).not.toHaveBeenCalled();
    });

    it("handles non-string or primitive values in extractPresenceIds and extractPresenceLineupIds", async () => {
      const mockModify = vi.fn();
      const mockFilter = vi.fn().mockReturnValue({ modify: mockModify });
      const mockEquals = vi.fn().mockReturnValue({ filter: mockFilter });

      vi.mocked(db.playerpresences.where).mockReturnValue({
        equals: mockEquals,
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      await markEntitiesSynced("/Matches/m1/presence", {
        periodNumber: 1,
        presenceItems: [
          { id: 123, matchLineupId: "456" },
          { id: "789", matchLineupId: "101" },
        ],
      });

      await markEntitiesSynced("/Matches/m1/substitutions", {
        periodNumber: 1,
        playerOutLineupId: 123,
        playerInLineupId: 456,
      });

      expect(db.playerpresences.where).toHaveBeenCalledWith("periodNumber");
    });

    it("handles extractEntityIds logic when endpoint path contains 'batch' or query string", async () => {
      const mockItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m1/events/batch",
          payload: JSON.stringify([{ id: "e1" }]),
        },
        {
          id: 2,
          actionType: "POST",
          endpoint: "/Matches/m1/events/?filter=active",
          payload: JSON.stringify([{ id: "e2" }]),
        },
      ];

      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockItems),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

      const processed = await processSyncQueue();
      expect(processed).toBe(2);
    });

    it("handles non-string matchLineupId in resolveEventTeamId and cached null team lookups", async () => {
      const lineupCache = new Map<string, string | null>();
      lineupCache.set("cached-null-lineup", null);

      vi.mocked(db.matchlineups.get).mockResolvedValue({
        playerRosterId: "r1",
      } as never);
      vi.mocked(db.playerrosters.get).mockResolvedValue({
        teamId: undefined,
      } as never);

      const mockItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m1/teams/placeholder/events",
          payload: JSON.stringify([{ id: "e1", matchLineupId: 12345 }]),
        },
        {
          id: 2,
          actionType: "POST",
          endpoint: "/Matches/m1/teams/placeholder/events",
          payload: JSON.stringify([
            { id: "e2", matchLineupId: "cached-null-lineup" },
          ]),
        },
        {
          id: 3,
          actionType: "POST",
          endpoint: "/Matches/m1/teams/placeholder/events",
          payload: JSON.stringify([
            { id: "e3", matchLineupId: "lineup-no-team" },
          ]),
        },
      ];

      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockItems),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

      const processed = await processSyncQueue();
      expect(processed).toBe(3);
    });

    it("handles resolveBatchTeamId with empty array or mixed teamIds in payload", async () => {
      vi.mocked(db.matchlineups.get).mockImplementation((async (id: string) => {
        if (id === "l-team1") return { playerRosterId: "r1" };
        if (id === "l-team2") return { playerRosterId: "r2" };
        return undefined;
      }) as never);

      vi.mocked(db.playerrosters.get).mockImplementation((async (
        id: string,
      ) => {
        if (id === "r1") return { teamId: "team-1" };
        if (id === "r2") return { teamId: "team-2" };
        return undefined;
      }) as never);

      const mockItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m1/teams/placeholder/events",
          payload: JSON.stringify([]),
        },
        {
          id: 2,
          actionType: "POST",
          endpoint: "/Matches/m1/teams/placeholder/events",
          payload: JSON.stringify([
            { id: "e1", matchLineupId: "l-team1" },
            { id: "e2", matchLineupId: "l-team2" },
          ]),
        },
      ];

      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockItems),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

      const processed = await processSyncQueue();
      expect(processed).toBe(2);
    });

    it("extracts 400 validation error with non-array error messages in extractBatchError", async () => {
      const mockLineups = [{ id: "l1", matchId: "m123" }];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      const error400SingleMsg = {
        status: 400,
        data: {
          errors: {
            General: "String error message rather than array",
          },
        },
      };

      vi.mocked(apiClient.post).mockRejectedValueOnce(error400SingleMsg);

      await expect(syncMatchBatch("m123")).rejects.toThrow(
        "String error message rather than array",
      );
    });

    it("cleans up PUT /presence/terminate queue items during syncMatchBatch when presences are synced", async () => {
      const mockLineups = [{ id: "l1", matchId: "m123" }];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
      vi.mocked(db.playerpresences.where).mockReturnValue({
        anyOf: mockAnyOf,
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({ modify: mockModify }),
        }),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["p1"],
      });

      const mockQueueItems = [
        {
          id: 1,
          actionType: "PUT",
          endpoint: "/Matches/m123/presence/terminate",
          payload: JSON.stringify({ periodNumber: 1 }),
        },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await syncMatchBatch("m123");

      expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    });

    it("cleans up POST /substitutions queue items with incomingPresenceId during syncMatchBatch when matching presence is synced", async () => {
      const mockLineups = [{ id: "l1", matchId: "m123" }];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
      vi.mocked(db.playerpresences.where).mockReturnValue({
        anyOf: mockAnyOf,
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({ modify: mockModify }),
        }),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["pres-new-123"],
      });

      const mockQueueItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m123/substitutions",
          payload: JSON.stringify({
            periodNumber: 1,
            playerOutLineupId: "l-out",
            playerInLineupId: "l-in",
            incomingPresenceId: "pres-new-123",
          }),
        },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await syncMatchBatch("m123");

      expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    });

    it("filters sync queue processing by targetMatchId when provided, leaving other matches queued", async () => {
      const mockItems = [
        {
          id: 1,
          actionType: "POST",
          endpoint: "/Matches/m-user1/anchors",
          payload: JSON.stringify([{ id: "a1" }]),
        },
        {
          id: 2,
          actionType: "POST",
          endpoint: "/Matches/m-user2/anchors",
          payload: JSON.stringify([{ id: "a2" }]),
        },
      ];

      vi.mocked(db.syncQueue.orderBy).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockItems),
      } as never);

      vi.mocked(apiClient.post).mockResolvedValue({ status: 201 });

      const processed = await processSyncQueue("m-user1");

      expect(processed).toBe(1);
      expect(apiClient.post).toHaveBeenCalledTimes(1);
      expect(apiClient.post).toHaveBeenCalledWith(
        "/Matches/m-user1/anchors",
        [{ id: "a1" }],
        expect.any(Object),
      );
      expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
      expect(db.syncQueue.delete).not.toHaveBeenCalledWith(2);
    });

    it("cleans up PUT /presence/terminate queue items in syncMatchBatch ONLY when all of their own presences matching timeOut are synced", async () => {
      const mockLineups = [
        { id: "l1", matchId: "m123" },
        { id: "l2", matchId: "m123" },
      ];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      const mockPresences = [
        // Mid-period exclusion exit for l1 (synced)
        {
          id: "p1-mid",
          matchLineupId: "l1",
          periodNumber: 1,
          timeIn: "2026-10-05T12:00:00.000Z",
          timeOut: "2026-10-05T12:03:00.000Z",
          isSynced: 0,
        },
        // Period-end exit for l1 after re-entry (NOT synced yet)
        {
          id: "p1-end",
          matchLineupId: "l1",
          periodNumber: 1,
          timeIn: "2026-10-05T12:05:00.000Z",
          timeOut: "2026-10-05T12:08:00.000Z",
          isSynced: 0,
        },
        // Period-end exit for l2 (synced)
        {
          id: "p2-end",
          matchLineupId: "l2",
          periodNumber: 1,
          timeIn: "2026-10-05T12:00:00.000Z",
          timeOut: "2026-10-05T12:08:00.000Z",
          isSynced: 0,
        },
      ];

      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockPresences),
      } as never);

      const mockModify = vi.fn();
      const mockAnyOf = vi.fn().mockReturnValue({ modify: mockModify });
      vi.mocked(db.playerpresences.where).mockReturnValue({
        anyOf: mockAnyOf,
      } as never);

      // Server synced p1-mid and p2-end, but NOT p1-end
      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["p1-mid", "p2-end"],
      });

      const mockQueueItems = [
        {
          id: 11,
          actionType: "PUT",
          endpoint: "/Matches/m123/presence/terminate",
          payload: JSON.stringify({
            periodNumber: 1,
            playerLineupIds: ["l1"],
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
        },
        {
          id: 12,
          actionType: "PUT",
          endpoint: "/Matches/m123/presence/terminate",
          payload: JSON.stringify({
            periodNumber: 1,
            playerLineupIds: ["l1", "l2"],
            timeOut: "2026-10-05T12:08:00.000Z",
          }),
        },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await syncMatchBatch("m123");

      // Item 11 (mid-period exit for l1 at 12:03) is fully synced -> deleted
      expect(db.syncQueue.delete).toHaveBeenCalledWith(11);
      // Item 12 (period-end exit for l1 and l2 at 12:08) is NOT fully synced because p1-end is not synced -> kept!
      expect(db.syncQueue.delete).not.toHaveBeenCalledWith(12);
    });

    it("retains PUT /presence/terminate queue item when local presence has isSynced === 1 from prior initialize but is NOT in syncedPresenceIds, and deletes it when ID is in syncedPresenceIds", async () => {
      const mockLineups = [{ id: "l1", matchId: "m123" }];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as never);

      const mockPresences = [
        {
          id: "p1-closed",
          matchLineupId: "l1",
          periodNumber: 1,
          timeIn: "2026-10-05T12:00:00.000Z",
          timeOut: "2026-10-05T12:03:00.000Z",
          isSynced: 1, // Marked synced by prior POST /presence/initialize
        },
      ];

      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockPresences),
      } as never);

      vi.mocked(db.playerpresences.where).mockReturnValue({
        anyOf: vi.fn().mockReturnValue({ modify: vi.fn() }),
      } as never);

      const mockQueueItems = [
        {
          id: 99,
          actionType: "PUT",
          endpoint: "/Matches/m123/presence/terminate",
          payload: JSON.stringify({
            periodNumber: 1,
            playerLineupIds: ["l1"],
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
        },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      // Case 1: p1-closed is NOT in syncedPresenceIds -> queue item 99 must be retained
      vi.mocked(apiClient.post).mockResolvedValueOnce({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["p-other"],
      });

      await syncMatchBatch("m123");
      expect(db.syncQueue.delete).not.toHaveBeenCalledWith(99);

      // Case 2: p1-closed IS in syncedPresenceIds -> queue item 99 is deleted
      vi.mocked(apiClient.post).mockResolvedValueOnce({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["p1-closed"],
      });

      await syncMatchBatch("m123");
      expect(db.syncQueue.delete).toHaveBeenCalledWith(99);
    });

    it("scopes syncPresences in markEntitiesSynced to exact timeOut for PUT /presence/terminate and marks explicit presence IDs for POST /presence/initialize", async () => {
      type PresenceFilterFn = (p: {
        id: string;
        matchLineupId: string;
        timeIn: string | null;
        timeOut: string | null;
      }) => boolean;

      let filterPredicate: PresenceFilterFn | undefined;
      const mockModify = vi.fn();
      const mockFilter = vi.fn().mockImplementation((fn: PresenceFilterFn) => {
        filterPredicate = fn;
        return { modify: mockModify };
      });

      vi.mocked(db.playerpresences.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({ filter: mockFilter }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      await markEntitiesSynced("/Matches/m1/presence/terminate", {
        periodNumber: 1,
        playerLineupIds: ["l1"],
        timeOut: "2026-10-05T12:03:00.000Z",
      });

      expect(filterPredicate).toBeDefined();
      if (filterPredicate) {
        // Matching timeOut -> true
        expect(
          filterPredicate({
            id: "p1-mid",
            matchLineupId: "l1",
            timeIn: "2026-10-05T12:00:00.000Z",
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
        ).toBe(true);
        // Different timeOut for same player in same period -> false!
        expect(
          filterPredicate({
            id: "p1-end",
            matchLineupId: "l1",
            timeIn: "2026-10-05T12:05:00.000Z",
            timeOut: "2026-10-05T12:08:00.000Z",
          }),
        ).toBe(false);
      }

      // Single-item POST /presence/initialize (shorthanded entry with timeOut === null)
      await markEntitiesSynced("/Matches/m1/presence/initialize", {
        periodNumber: 1,
        timeIn: "2026-10-05T12:04:00.000Z",
        presenceItems: [{ id: "p1-shorthanded-entry", matchLineupId: "l1" }],
      });

      if (filterPredicate) {
        expect(
          filterPredicate({
            id: "p1-shorthanded-entry",
            matchLineupId: "l1",
            timeIn: "2026-10-05T12:04:00.000Z",
            timeOut: null,
          }),
        ).toBe(true);
        // Earlier closed presence on the same lineup MUST NOT be marked synced by POST /presence/initialize
        expect(
          filterPredicate({
            id: "p1-earlier-closed",
            matchLineupId: "l1",
            timeIn: "2026-10-05T12:00:00.000Z",
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
        ).toBe(false);
      }
    });

    it("includes db.matchlineups in syncMatchBatch Dexie transaction table list", async () => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId: "m123" }]),
        }),
      } as never);
      vi.mocked(db.gameevents.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as never);
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }),
      } as never);
      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as never);
      vi.mocked(db.syncQueue.toArray).mockResolvedValue([]);
      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: [],
      });

      await syncMatchBatch("m123");

      expect(db.transaction).toHaveBeenCalledWith(
        "rw",
        expect.arrayContaining([
          db.gameevents,
          db.timeanchors,
          db.playerpresences,
          db.syncQueue,
          db.matchlineups,
        ]),
        expect.any(Function),
      );
    });

    it("preserves PUT /presence/terminate queue items when loadMatchPresencesForCleanup throws or returns no matching presences", async () => {
      const mockQueueItems = [
        {
          id: 21,
          actionType: "PUT",
          endpoint: "/Matches/m123/presence/terminate",
          payload: JSON.stringify({
            periodNumber: 1,
            playerLineupIds: ["l1"],
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
        },
      ];

      vi.mocked(db.gameevents.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as never);
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }),
      } as never);
      vi.mocked(db.playerpresences.where).mockReturnValue({
        anyOf: vi.fn().mockReturnValue({ modify: vi.fn() }),
      } as never);
      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      // Server returns a synced presence ID (syncedPresences.size >= playerLineupIds.length)
      vi.mocked(apiClient.post).mockResolvedValue({
        syncedEventIds: [],
        syncedAnchorIds: [],
        syncedPresenceIds: ["p-other"],
      });

      // Case 1: loadMatchPresencesForCleanup returns empty presences
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId: "m123" }]),
        }),
      } as never);
      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      } as never);

      await syncMatchBatch("m123");
      expect(db.syncQueue.delete).not.toHaveBeenCalledWith(21);

      // Case 2: loadMatchPresencesForCleanup throws during cleanup
      vi.mocked(db.matchlineups.where)
        .mockReturnValueOnce({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId: "m123" }]),
          }),
        } as never)
        .mockReturnValueOnce({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockRejectedValue(new Error("Transaction scope error")),
          }),
        } as never);

      await syncMatchBatch("m123");
      expect(db.syncQueue.delete).not.toHaveBeenCalledWith(21);
    });

    it.each([403, 409])(
      "rolls back a real Dexie %i purge when finalizeMatch locks the match mid-purge and aborts finalization",
      async (status) => {
        vi.resetModules();
        vi.doUnmock("../../db/ttaDatabase");

        const { default: RealDexie } = await import("dexie");
        const { db: realDb } = await import("../../db/ttaDatabase");
        const realSync = await import("../../services/syncService");
        const { apiClient: realApiClient } = await import("../../api/client");
        const { matchLockService: realLock } = await import(
          "../../services/matchLockService"
        );
        const { matchFinalizationService: realFinalization } = await import(
          "../../services/matchFinalizationService"
        );

        await realDb.delete();
        await realDb.open();
        const consoleWarnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => {});

        let finalization: Promise<void> | undefined;
        const startFinalizationOnTerminalMark = (modifications: object) => {
          const isTerminalMark =
            (modifications as Partial<TimeAnchor>).isSynced === -1;
          if (isTerminalMark && !finalization) {
            finalization = RealDexie.ignoreTransaction(() =>
              realFinalization.finalizeMatch({
                matchId: "real-m1",
                activeTeamId: "team-home",
                homeScore: 1,
                guestScore: 0,
                temperature: null,
              }),
            );
          }
          return undefined;
        };

        try {
          await realDb.timeanchors.add({
            id: "guest-a1",
            matchId: "real-m1",
            teamId: "team-guest",
            periodNumber: 1,
            type: 0,
            timestamp: "2026-10-05T12:00:00.000Z",
            sequenceNumber: 1,
            isSynced: 0,
          });
          const queueId = await realDb.syncQueue.add({
            actionType: "POST",
            endpoint: "/Matches/real-m1/anchors",
            payload: JSON.stringify([{ id: "guest-a1", teamId: "team-guest" }]),
            createdAt: "2026-10-05T12:00:00.000Z",
          });
          realDb.timeanchors.hook("updating", startFinalizationOnTerminalMark);

          const finalizationRejection = { status, message: "Rejected again" };
          vi.mocked(realApiClient.post)
            .mockRejectedValueOnce({ status })
            .mockResolvedValueOnce({
              syncedEventIds: [],
              syncedAnchorIds: [],
              syncedPresenceIds: [],
            })
            .mockRejectedValueOnce(finalizationRejection);

          await expect(realSync.processSyncQueue("real-m1")).resolves.toBe(0);
          expect(finalization).toBeDefined();
          await expect(finalization).rejects.toBe(finalizationRejection);

          expect((await realDb.timeanchors.get("guest-a1"))?.isSynced).toBe(0);
          expect(await realDb.syncQueue.get(queueId)).toEqual(
            expect.objectContaining({ endpoint: "/Matches/real-m1/anchors" }),
          );
          expect(realApiClient.post).toHaveBeenCalledTimes(3);
          expect(realApiClient.put).not.toHaveBeenCalled();
          expect(realLock.isMatchLocked("real-m1")).toBe(false);
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            "Sync purge aborted for endpoint /Matches/real-m1/anchors because its match is being finalized. Keeping the batch queued.",
          );
        } finally {
          realDb.timeanchors
            .hook("updating")
            .unsubscribe(startFinalizationOnTerminalMark);
          vi.mocked(realApiClient.post).mockReset();
          consoleWarnSpy.mockRestore();
          await realDb.delete();
        }
      },
    );

    it("executes syncMatchBatch cleanup inside a real Dexie transaction with matchlineups included", async () => {
      vi.resetModules();
      vi.doUnmock("../../db/ttaDatabase");

      const realDbModule = await import("../../db/ttaDatabase");
      const realSyncModule = await import("../../services/syncService");
      const realApiClientModule = await import("../../api/client");

      const realDb = realDbModule.db;
      await realDb.delete();
      await realDb.open();

      try {
        await realDb.matchlineups.add({
          id: "real-l1",
          matchId: "real-m1",
          playerRosterId: "real-r1",
          number: 7,
          positionId: null,
        });
        await realDb.playerpresences.add({
          id: "real-p1",
          matchLineupId: "real-l1",
          periodNumber: 1,
          timeIn: "2026-10-05T12:00:00.000Z",
          timeOut: "2026-10-05T12:03:00.000Z",
          sequenceNumber: 1,
          isSynced: 0,
        });
        const queueId = await realDb.syncQueue.add({
          actionType: "PUT",
          endpoint: "/Matches/real-m1/presence/terminate",
          payload: JSON.stringify({
            periodNumber: 1,
            playerLineupIds: ["real-l1"],
            timeOut: "2026-10-05T12:03:00.000Z",
          }),
          createdAt: "2026-10-05T12:03:00.000Z",
        });

        vi.mocked(realApiClientModule.apiClient.post).mockResolvedValueOnce({
          syncedEventIds: [],
          syncedAnchorIds: [],
          syncedPresenceIds: ["real-p1"],
        });

        await realSyncModule.syncMatchBatch("real-m1");

        const updatedPresence = await realDb.playerpresences.get("real-p1");
        expect(updatedPresence?.isSynced).toBe(1);

        const remainingQueueItem = await realDb.syncQueue.get(queueId);
        expect(remainingQueueItem).toBeUndefined();
      } finally {
        await realDb.delete();
      }
    });
  });
});

describe("resolveAnchorBatchTeamKey", () => {
  it("returns the shared teamId for single-team anchor payloads", () => {
    expect(
      resolveAnchorBatchTeamKey([
        { teamId: "team-home" },
        { teamId: "team-home" },
      ]),
    ).toBe("team-home");
    expect(resolveAnchorBatchTeamKey({ teamId: " team-guest " })).toBe(
      "team-guest",
    );
  });

  it("returns a dedicated key for anchors without teamId", () => {
    expect(resolveAnchorBatchTeamKey([{ id: "a1" }, null])).toBe(
      "NO_ANCHOR_TEAM",
    );
  });

  it("returns UNRESOLVED for mixed-team or empty payloads", () => {
    expect(
      resolveAnchorBatchTeamKey([
        { teamId: "team-home" },
        { teamId: "team-guest" },
      ]),
    ).toBe("UNRESOLVED");
    expect(
      resolveAnchorBatchTeamKey([{ teamId: "team-home" }, { id: "legacy" }]),
    ).toBe("UNRESOLVED");
    expect(resolveAnchorBatchTeamKey([])).toBe("UNRESOLVED");
  });
});
