import { describe, it, expect, beforeEach, vi } from "vitest";
import { db } from "../../db/ttaDatabase";
import { matchLockService } from "../../services/matchLockService";
import {
  initializePeriodPresenceTx,
  terminatePeriodPresenceTx,
  substitutePlayerTx,
  enterShorthandedPlayerTx,
  terminateSinglePlayerPresenceInTx,
  revertSinglePlayerAutoExitInTx,
  findLatestClosedPresenceForPlayerInTx,
} from "../../db/presenceService";

vi.mock("../../db/ttaDatabase", () => ({
  db: {
    matchlineups: {
      where: vi.fn(),
    },
    playerpresences: {
      bulkAdd: vi.fn(),
      where: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      orderBy: vi.fn().mockReturnValue({
        last: vi.fn().mockResolvedValue(undefined),
      }),
    },
    gameevents: {
      orderBy: vi.fn().mockReturnValue({
        last: vi.fn().mockResolvedValue(undefined),
      }),
    },
    timeanchors: {
      orderBy: vi.fn().mockReturnValue({
        last: vi.fn().mockResolvedValue(undefined),
      }),
    },
    syncQueue: {
      add: vi.fn(),
      filter: vi.fn(),
      delete: vi.fn(),
    },
    transaction: vi.fn((_mode, _tables, cb) => cb()),
  },
}));

describe("presenceService Database Transactions", () => {
  const mockMatchId = "match-123";
  const mockPeriodNumber = 1;
  const mockPlayerLineupIds = ["lineup-1", "lineup-2"];
  const mockStartTimestamp = "2026-07-22T10:00:00.000Z";

  beforeEach(() => {
    vi.clearAllMocks();
    matchLockService.clearAllMatchLocks();
    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);
  });

  it("initializePeriodPresenceTx should bulk-add unsynced presences locally without enqueuing a sync request", async () => {
    await initializePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      mockPlayerLineupIds,
      mockStartTimestamp,
    );

    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      [db.playerpresences, db.gameevents, db.timeanchors],
      expect.any(Function),
    );

    expect(db.playerpresences.bulkAdd).toHaveBeenCalledWith([
      {
        id: expect.any(String),
        matchLineupId: "lineup-1",
        periodNumber: mockPeriodNumber,
        timeIn: mockStartTimestamp,
        timeOut: null,
        sequenceNumber: expect.any(Number),
        isSynced: 0,
      },
      {
        id: expect.any(String),
        matchLineupId: "lineup-2",
        periodNumber: mockPeriodNumber,
        timeIn: mockStartTimestamp,
        timeOut: null,
        sequenceNumber: expect.any(Number),
        isSynced: 0,
      },
    ]);

    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("terminatePeriodPresenceTx should find and close all active player presences evaluating filter predicates", async () => {
    const mockEndTimestamp = "2026-07-22T10:08:00.000Z";

    const mockPresencesDataset = [
      { id: "pres-1", matchLineupId: "lineup-1", timeOut: null },
      { id: "pres-2", matchLineupId: "lineup-2", timeOut: null },
      {
        id: "pres-closed",
        matchLineupId: "lineup-1",
        timeOut: "2026-07-22T10:04:00.000Z",
      },
      { id: "pres-other", matchLineupId: "lineup-3", timeOut: null },
    ];

    const filterMock = vi.fn(
      (predicate: (p: (typeof mockPresencesDataset)[0]) => boolean) => {
        const filtered = mockPresencesDataset.filter(predicate);
        return {
          toArray: vi.fn().mockResolvedValue(filtered),
        };
      },
    );

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: filterMock,
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await terminatePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      mockPlayerLineupIds,
      mockEndTimestamp,
    );

    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-1", {
      timeOut: mockEndTimestamp,
      isSynced: 0,
      closedByPeriodEnd: true,
    });
    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-2", {
      timeOut: mockEndTimestamp,
      isSynced: 0,
      closedByPeriodEnd: true,
    });
    expect(db.playerpresences.update).not.toHaveBeenCalledWith(
      "pres-closed",
      expect.anything(),
    );
    expect(db.playerpresences.update).not.toHaveBeenCalledWith(
      "pres-other",
      expect.anything(),
    );

    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      [db.playerpresences, db.matchlineups],
      expect.any(Function),
    );
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("terminatePeriodPresenceTx should resolve candidate lineup IDs from db.matchlineups when available", async () => {
    const mockEndTimestamp = "2026-07-22T10:08:00.000Z";
    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([{ id: "lineup-1", matchId: mockMatchId }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const mockPresencesDataset = [
      { id: "pres-1", matchLineupId: "lineup-1", timeOut: null },
      { id: "pres-foreign", matchLineupId: "lineup-foreign", timeOut: null },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn(
          (predicate: (p: (typeof mockPresencesDataset)[0]) => boolean) => ({
            toArray: vi
              .fn()
              .mockResolvedValue(mockPresencesDataset.filter(predicate)),
          }),
        ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await terminatePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      ["lineup-1", "lineup-foreign"],
      mockEndTimestamp,
    );

    expect(db.playerpresences.update).toHaveBeenCalledTimes(1);
    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-1", {
      timeOut: mockEndTimestamp,
      isSynced: 0,
      closedByPeriodEnd: true,
    });
  });

  it("substitutePlayerTx should cleanly close active player and open a new presence locally without enqueuing a sync request", async () => {
    const mockPresencesDataset = [
      {
        id: "pres-closed",
        matchLineupId: "lineup-out",
        timeOut: "2026-07-22T10:01:00.000Z",
      },
      { id: "pres-out", matchLineupId: "lineup-out", timeOut: null },
    ];

    const filterMock = vi.fn(
      (predicate: (p: (typeof mockPresencesDataset)[0]) => boolean) => {
        const filtered = mockPresencesDataset.filter(predicate);
        return {
          first: vi.fn().mockResolvedValue(filtered[0]),
        };
      },
    );

    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: filterMock,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const newPresenceId = await substitutePlayerTx(
      mockMatchId,
      mockPeriodNumber,
      "lineup-out",
      "lineup-in",
    );

    expect(newPresenceId).toBeDefined();

    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-out", {
      timeOut: expect.any(String),
      isSynced: 0,
    });

    expect(db.playerpresences.add).toHaveBeenCalledWith({
      id: newPresenceId,
      matchLineupId: "lineup-in",
      periodNumber: mockPeriodNumber,
      timeIn: expect.any(String),
      timeOut: null,
      sequenceNumber: expect.any(Number),
      isSynced: 0,
    });

    const [, closedChanges] = vi.mocked(db.playerpresences.update).mock
      .calls[0] as unknown as [string, { timeOut: string }];
    expect(vi.mocked(db.playerpresences.add).mock.calls[0][0].timeIn).toBe(
      closedChanges.timeOut,
    );
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("substitutePlayerTx should throw an error if no active presence exists for outgoing player", async () => {
    const filterMock = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue(undefined),
    });

    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: filterMock,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await expect(
      substitutePlayerTx(
        mockMatchId,
        mockPeriodNumber,
        "lineup-out",
        "lineup-in",
      ),
    ).rejects.toThrow("No active presence found for the outgoing player.");
  });

  it("terminatePeriodPresenceTx should close only presences still open at period end without enqueuing sync requests", async () => {
    const mockEndTimestamp = "2026-07-22T10:08:00.000Z";

    // lineup-2 already closed mid-period via disciplinary exit; only lineup-1 is open
    const mockPresencesDataset = [
      { id: "pres-1", matchLineupId: "lineup-1", timeOut: null },
      {
        id: "pres-2-closed",
        matchLineupId: "lineup-2",
        timeOut: "2026-07-22T10:05:00.000Z",
      },
    ];

    const filterMock = vi.fn(
      (predicate: (p: (typeof mockPresencesDataset)[0]) => boolean) => {
        const filtered = mockPresencesDataset.filter(predicate);
        return {
          toArray: vi.fn().mockResolvedValue(filtered),
        };
      },
    );

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: filterMock,
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await terminatePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      ["lineup-1", "lineup-2"],
      mockEndTimestamp,
    );

    expect(db.playerpresences.update).toHaveBeenCalledTimes(1);
    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-1", {
      timeOut: mockEndTimestamp,
      isSynced: 0,
      closedByPeriodEnd: true,
    });
    expect(db.syncQueue.add).not.toHaveBeenCalled();

    // When all presences are already closed, nothing is updated
    vi.clearAllMocks();
    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);
    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await terminatePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      [],
      mockEndTimestamp,
    );
    expect(db.playerpresences.update).not.toHaveBeenCalled();
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("enterShorthandedPlayerTx should open a new unsynced presence locally without enqueuing a sync request", async () => {
    const filterMock = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue(undefined),
    });
    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: filterMock,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const entryTime = "2026-07-22T10:03:00.000Z";
    const newId = await enterShorthandedPlayerTx(
      mockMatchId,
      mockPeriodNumber,
      "lineup-in",
      entryTime,
    );

    expect(newId).toBeDefined();
    expect(db.playerpresences.add).toHaveBeenCalledWith({
      id: newId,
      matchLineupId: "lineup-in",
      periodNumber: mockPeriodNumber,
      timeIn: entryTime,
      timeOut: null,
      sequenceNumber: expect.any(Number),
      isSynced: 0,
    });
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("enterShorthandedPlayerTx should throw if player already has an open presence in the period", async () => {
    const filterMock = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue({
        id: "existing-open",
        matchLineupId: "lineup-in",
        timeOut: null,
      }),
    });
    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: filterMock,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await expect(
      enterShorthandedPlayerTx(mockMatchId, mockPeriodNumber, "lineup-in"),
    ).rejects.toThrow("Player already has an active presence in this period.");
  });

  it("enterShorthandedPlayerTx should allow entry when open count is below maxAllowedActive", async () => {
    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "lineup-1", matchId: mockMatchId },
          { id: "lineup-in", matchId: mockMatchId },
        ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const periodOpenPool = [
      { id: "p-1", matchLineupId: "lineup-1", timeOut: null },
      { id: "p-other-match", matchLineupId: "foreign-lineup", timeOut: null },
    ];

    vi.mocked(db.playerpresences.where).mockImplementation((arg: unknown) => {
      if (arg === "periodNumber") {
        return {
          equals: vi.fn().mockReturnValue({
            filter: vi.fn(
              (predicate: (p: (typeof periodOpenPool)[0]) => boolean) => ({
                toArray: vi
                  .fn()
                  .mockResolvedValue(periodOpenPool.filter(predicate)),
              }),
            ),
          }),
        } as unknown as ReturnType<typeof db.playerpresences.where>;
      }
      return {
        filter: vi.fn().mockReturnValue({
          first: vi.fn().mockResolvedValue(undefined),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>;
    });

    const entryTime = "2026-07-22T10:03:00.000Z";
    const newId = await enterShorthandedPlayerTx(
      mockMatchId,
      mockPeriodNumber,
      "lineup-in",
      entryTime,
      2,
    );

    expect(newId).toBeDefined();
    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      [db.playerpresences, db.gameevents, db.timeanchors, db.matchlineups],
      expect.any(Function),
    );
    expect(db.playerpresences.add).toHaveBeenCalledTimes(1);
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("enterShorthandedPlayerTx should reject entry when open count is at maxAllowedActive", async () => {
    const periodOpenPool = [
      { id: "p-1", matchLineupId: "lineup-1", timeOut: null },
      { id: "p-2", matchLineupId: "lineup-2", timeOut: null },
    ];

    vi.mocked(db.playerpresences.where).mockImplementation((arg: unknown) => {
      if (arg === "periodNumber") {
        return {
          equals: vi.fn().mockReturnValue({
            filter: vi.fn(
              (predicate: (p: (typeof periodOpenPool)[0]) => boolean) => ({
                toArray: vi
                  .fn()
                  .mockResolvedValue(periodOpenPool.filter(predicate)),
              }),
            ),
          }),
        } as unknown as ReturnType<typeof db.playerpresences.where>;
      }
      return {
        filter: vi.fn().mockReturnValue({
          first: vi.fn().mockResolvedValue(undefined),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>;
    });

    await expect(
      enterShorthandedPlayerTx(
        mockMatchId,
        mockPeriodNumber,
        "lineup-in",
        "2026-07-22T10:03:00.000Z",
        2,
      ),
    ).rejects.toThrow("Cannot exceed the limit of 2 active players.");
    expect(db.playerpresences.add).not.toHaveBeenCalled();
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("enterShorthandedPlayerTx should reject entry when maxAllowedActive is 0", async () => {
    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(undefined),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    await expect(
      enterShorthandedPlayerTx(
        mockMatchId,
        mockPeriodNumber,
        "lineup-in",
        "2026-07-22T10:03:00.000Z",
        0,
      ),
    ).rejects.toThrow("Cannot exceed the limit of 0 active players.");
    expect(db.playerpresences.add).not.toHaveBeenCalled();
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("terminateSinglePlayerPresenceInTx should close open presence and clamp timeOut >= timeIn", async () => {
    const filterMock = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue({
        id: "pres-open",
        matchLineupId: "lineup-1",
        periodNumber: 1,
        timeIn: "2026-07-22T10:05:00.000Z",
        timeOut: null,
      }),
    });
    vi.mocked(db.playerpresences.where).mockReturnValue({
      filter: filterMock,
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    // Exit timestamp is earlier than timeIn (e.g. older event edited after substitution)
    const closed = await terminateSinglePlayerPresenceInTx(
      mockMatchId,
      "lineup-1",
      "2026-07-22T10:02:00.000Z",
      1,
    );

    expect(closed).toBe(true);
    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-open", {
      timeOut: "2026-07-22T10:05:00.000Z",
      isSynced: 0,
    });
    expect(db.syncQueue.add).not.toHaveBeenCalled();
  });

  it("terminateSinglePlayerPresenceInTx should support match-wide open presence lookup without periodNumber and return false when none is open", async () => {
    const presencesPool = [
      {
        id: "pres-closed-p1",
        matchLineupId: "lineup-1",
        periodNumber: 1,
        timeIn: "2026-07-22T10:00:00.000Z",
        timeOut: "2026-07-22T10:05:00.000Z",
      },
      {
        id: "pres-open-p2",
        matchLineupId: "lineup-1",
        periodNumber: 2,
        timeIn: "",
        timeOut: null,
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        filter: vi.fn(
          (predicate: (p: (typeof presencesPool)[0]) => boolean) => ({
            first: vi
              .fn()
              .mockResolvedValue(presencesPool.filter(predicate)[0]),
          }),
        ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const closed = await terminateSinglePlayerPresenceInTx(
      mockMatchId,
      "lineup-1",
      "2026-07-22T10:12:00.000Z",
    );

    expect(closed).toBe(true);
    expect(db.playerpresences.update).toHaveBeenCalledWith("pres-open-p2", {
      timeOut: "2026-07-22T10:12:00.000Z",
      isSynced: 0,
    });

    // Returns false when no open presence exists
    vi.mocked(db.playerpresences.where).mockReturnValueOnce({
      filter: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(undefined),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const closedNone = await terminateSinglePlayerPresenceInTx(
      mockMatchId,
      "lineup-1",
      "2026-07-22T10:15:00.000Z",
      2,
    );
    expect(closedNone).toBe(false);
  });

  describe("revertSinglePlayerAutoExitInTx", () => {
    it("should reopen the latest unsynced closed presence among multiple closed intervals without touching syncQueue", async () => {
      const exitTimestamp = "2026-07-22T10:04:00.000Z";
      const earlierClosed = {
        id: "pres-earlier",
        matchLineupId: "lineup-11",
        periodNumber: 2,
        timeIn: "2026-07-22T10:00:00.000Z",
        timeOut: "2026-07-22T10:02:00.000Z",
        sequenceNumber: 2,
        isSynced: 1,
      };
      const latestClosed = {
        id: "pres-auto-exit",
        matchLineupId: "lineup-11",
        periodNumber: 2,
        timeIn: "2026-07-22T10:03:00.000Z",
        timeOut: exitTimestamp,
        sequenceNumber: 4,
        isSynced: 0,
      };

      // Exercise fallback query via where("matchLineupId").equals(...)
      vi.mocked(db.playerpresences.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([earlierClosed, latestClosed]),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        exitTimestamp,
      );

      expect(reverted).toBe(true);
      expect(db.syncQueue.filter).not.toHaveBeenCalled();
      expect(db.syncQueue.delete).not.toHaveBeenCalled();
      expect(db.playerpresences.update).toHaveBeenCalledWith("pres-auto-exit", {
        timeOut: null,
        isSynced: 0,
      });
    });

    it("should resolve tie-breaking by timeIn when sequenceNumbers match and reopen the later interval", async () => {
      const firstInterval = {
        id: "pres-seq-tie-1",
        matchLineupId: "lineup-11",
        periodNumber: 2,
        timeIn: "custom-time-01",
        timeOut: "custom-time-02",
        sequenceNumber: 4,
        isSynced: 0,
      };
      const secondInterval = {
        id: "pres-seq-tie-2",
        matchLineupId: "lineup-11",
        periodNumber: 2,
        timeIn: "custom-time-03",
        timeOut: "custom-time-04",
        sequenceNumber: 4,
        isSynced: 0,
      };

      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([firstInterval, secondInterval]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        "custom-time-04",
      );

      expect(reverted).toBe(true);
      expect(db.playerpresences.update).toHaveBeenCalledWith("pres-seq-tie-2", {
        timeOut: null,
        isSynced: 0,
      });
    });

    it("should never reopen a presence that End Period closed, even when the timestamps match", async () => {
      const periodEndTimestamp = "2026-07-22T10:08:00.000Z";
      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "pres-period-end",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "2026-07-22T10:00:00.000Z",
            timeOut: periodEndTimestamp,
            sequenceNumber: 4,
            isSynced: 0,
            closedByPeriodEnd: true,
          },
        ]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        periodEndTimestamp,
      );

      expect(reverted).toBe(false);
      expect(db.playerpresences.update).not.toHaveBeenCalled();
    });

    it("should refuse to reopen a presence while the match is locked for finalization", async () => {
      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "pres-locked",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "custom-time-03",
            timeOut: "custom-time-04",
            sequenceNumber: 4,
            isSynced: 0,
          },
        ]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);
      matchLockService.lockMatchForFinalization(mockMatchId);

      await expect(
        revertSinglePlayerAutoExitInTx(
          mockMatchId,
          "lineup-11",
          2,
          "custom-time-04",
        ),
      ).rejects.toThrow(
        `Cannot revert player exit: match ${mockMatchId} is locked for finalization.`,
      );
      expect(db.playerpresences.update).not.toHaveBeenCalled();
    });

    it("should revert latest unsynced single-player auto-exit when eventTimestamp is omitted and locate latest closed presence across periods", async () => {
      const period1Closed = {
        id: "pres-p1-closed",
        matchLineupId: "lineup-11",
        periodNumber: 1,
        timeIn: "2026-07-22T10:00:00.000Z",
        timeOut: "2026-07-22T10:08:00.000Z",
        sequenceNumber: 2,
        isSynced: 1,
      };
      const period2Closed = {
        id: "pres-p2-closed",
        matchLineupId: "lineup-11",
        periodNumber: 2,
        timeIn: "2026-07-22T10:10:00.000Z",
        timeOut: "2026-07-22T10:14:00.000Z",
        sequenceNumber: 6,
        isSynced: 0,
      };

      vi.mocked(db.playerpresences.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([period1Closed, period2Closed]),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const latest = await findLatestClosedPresenceForPlayerInTx("lineup-11");
      expect(latest?.id).toBe("pres-p2-closed");

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
      );

      expect(reverted).toBe(true);
      expect(db.playerpresences.update).toHaveBeenCalledWith("pres-p2-closed", {
        timeOut: null,
        isSynced: 0,
      });
    });

    it("should not revert if the player already has an open presence in the period", async () => {
      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "pres-closed",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "2026-07-22T10:00:00.000Z",
            timeOut: "2026-07-22T10:04:00.000Z",
            sequenceNumber: 2,
            isSynced: 0,
          },
          {
            id: "pres-reentered",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "2026-07-22T10:04:25.000Z",
            timeOut: null,
            sequenceNumber: 5,
            isSynced: 0,
          },
        ]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        "2026-07-22T10:04:00.000Z",
      );

      expect(reverted).toBe(false);
      expect(db.syncQueue.delete).not.toHaveBeenCalled();
      expect(db.playerpresences.update).not.toHaveBeenCalled();
    });

    it("should not revert when closed presence timestamp does not match event timestamp", async () => {
      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "pres-other-exit",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "2026-07-22T10:00:00.000Z",
            timeOut: "2026-07-22T10:06:00.000Z",
            sequenceNumber: 4,
            isSynced: 0,
          },
        ]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const reverted = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        "2026-07-22T10:04:00.000Z",
      );

      expect(reverted).toBe(false);
      expect(db.syncQueue.delete).not.toHaveBeenCalled();
      expect(db.playerpresences.update).not.toHaveBeenCalled();
    });

    it("should never reopen a presence of an already synchronized period", async () => {
      const exitTimestamp = "2026-07-22T10:08:00.000Z";
      vi.mocked(db.playerpresences.where).mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "pres-synced",
            matchLineupId: "lineup-11",
            periodNumber: 2,
            timeIn: "2026-07-22T10:00:00.000Z",
            timeOut: exitTimestamp,
            sequenceNumber: 4,
            isSynced: 1,
          },
        ]),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const revertedSynced = await revertSinglePlayerAutoExitInTx(
        mockMatchId,
        "lineup-11",
        2,
        exitTimestamp,
      );

      expect(revertedSynced).toBe(false);
      expect(db.playerpresences.update).not.toHaveBeenCalled();
    });
  });

  describe("finalization lock", () => {
    beforeEach(() => {
      matchLockService.lockMatchForFinalization(mockMatchId);
    });

    it.each([
      [
        "initialize period presence",
        () =>
          initializePeriodPresenceTx(
            mockMatchId,
            mockPeriodNumber,
            mockPlayerLineupIds,
            mockStartTimestamp,
          ),
      ],
      [
        "terminate period presence",
        () =>
          terminatePeriodPresenceTx(
            mockMatchId,
            mockPeriodNumber,
            mockPlayerLineupIds,
            mockStartTimestamp,
          ),
      ],
      [
        "substitute player",
        () =>
          substitutePlayerTx(
            mockMatchId,
            mockPeriodNumber,
            "lineup-out",
            "lineup-in",
          ),
      ],
      [
        "enter player",
        () =>
          enterShorthandedPlayerTx(mockMatchId, mockPeriodNumber, "lineup-in"),
      ],
      [
        "close player presence",
        () =>
          terminateSinglePlayerPresenceInTx(
            mockMatchId,
            "lineup-1",
            mockStartTimestamp,
          ),
      ],
    ])(
      "rejects '%s' while the match is locked for finalization",
      async (action, write) => {
        await expect(write()).rejects.toThrow(
          `Cannot ${action}: match ${mockMatchId} is locked for finalization.`,
        );
        expect(db.transaction).not.toHaveBeenCalled();
        expect(db.playerpresences.update).not.toHaveBeenCalled();
        expect(db.playerpresences.add).not.toHaveBeenCalled();
        expect(db.playerpresences.bulkAdd).not.toHaveBeenCalled();
      },
    );
  });
  it("initializePeriodPresenceTx should keep sequence numbers monotonic across both teams' anchors of the same match", async () => {
    vi.mocked(db.timeanchors.orderBy).mockReturnValueOnce({
      last: vi.fn().mockResolvedValue({
        id: "guest-anchor-latest",
        matchId: mockMatchId,
        teamId: "team-guest",
        periodNumber: 1,
        type: 0,
        timestamp: mockStartTimestamp,
        sequenceNumber: 41,
        isSynced: 0,
      }),
    } as unknown as ReturnType<typeof db.timeanchors.orderBy>);

    await initializePeriodPresenceTx(
      mockMatchId,
      mockPeriodNumber,
      mockPlayerLineupIds,
      mockStartTimestamp,
    );

    expect(db.timeanchors.orderBy).toHaveBeenCalledWith("sequenceNumber");
    const presences = vi.mocked(db.playerpresences.bulkAdd).mock
      .calls[0][0] as unknown as Array<{ sequenceNumber: number }>;
    expect(presences.map((p) => p.sequenceNumber)).toEqual([42, 43]);
  });
});
