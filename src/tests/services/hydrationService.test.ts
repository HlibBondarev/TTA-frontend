import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  hydrateMatchData,
  checkUnfinishedMatch,
  discardUnfinishedMatch,
  getMatchRecoveryState,
  recoverRecentActions,
  deleteLocalMatchEntitiesForUser,
  StaleUserError,
  mapTimeAnchorResponseToLocal,
  isActiveLocalDraft,
  type TimeAnchorResponse,
} from "../../services/hydrationService";
import { apiClient } from "../../api/client";
import { sportService } from "../../services/sportService";
import {
  db,
  type EventDefinitionLookup,
  type GameEvent,
  type MatchLookup,
  type PlayerPresence,
  type TimeAnchor,
} from "../../db/ttaDatabase";
import { store } from "../../store";
import { incrementHydrationVersion } from "../../features/matches/store/matchSlice";

vi.mock("../../store", () => ({
  store: {
    dispatch: vi.fn(),
  },
}));

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../../services/sportService", () => ({
  sportService: {
    getSportConfigurations: vi.fn(),
  },
}));

vi.mock("../../db/ttaDatabase", () => ({
  db: {
    transaction: vi.fn(),
    matches: {
      put: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(),
      toArray: vi.fn().mockResolvedValue([]),
    },
    tournaments: { put: vi.fn(), get: vi.fn(), delete: vi.fn() },
    sportconfigurations: { put: vi.fn(), get: vi.fn() },
    matchlineups: {
      where: vi.fn(),
      bulkPut: vi.fn(),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
    timeanchors: {
      where: vi.fn(),
      bulkPut: vi.fn(),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
    playerpresences: {
      filter: vi.fn(),
      where: vi.fn(),
      bulkPut: vi.fn(),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
    gameevents: {
      filter: vi.fn(),
      where: vi.fn(),
      bulkPut: vi.fn(),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
    eventdefinitions: {
      bulkPut: vi.fn(),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(0),
          toArray: vi.fn().mockResolvedValue([]),
        }),
        anyOf: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
    usereventpresets: {
      bulkPut: vi.fn(),
      where: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      }),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    syncQueue: {
      put: vi.fn().mockResolvedValue(1),
      toArray: vi.fn().mockResolvedValue([]),
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
        primaryKeys: vi.fn().mockResolvedValue([]),
      }),
      delete: vi.fn().mockResolvedValue(undefined),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe("Hydration Service", () => {
  const matchId = "m-123";
  const teamId = "team-456";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockReset();
    vi.mocked(apiClient.delete).mockReset();
    vi.mocked(sportService.getSportConfigurations).mockReset();

    vi.mocked(db.transaction)
      .mockReset()
      .mockImplementation((async (
        _mode: string,
        _tables: unknown,
        callback: () => Promise<void>,
      ) => {
        await callback();
      }) as unknown as typeof db.transaction);

    vi.mocked(db.matches.get).mockReset();
    vi.mocked(db.matches.put).mockReset();
    vi.mocked(db.matches.delete)
      .mockReset()
      .mockResolvedValue(1 as never);
    vi.mocked(db.matches.toArray).mockReset().mockResolvedValue([]);
    vi.mocked(db.tournaments.get).mockReset().mockResolvedValue(null);
    vi.mocked(db.tournaments.put).mockReset();
    vi.mocked(db.tournaments.delete).mockReset();
    vi.mocked(db.sportconfigurations.get).mockReset();
    vi.mocked(db.sportconfigurations.put).mockReset();

    vi.stubGlobal("navigator", { onLine: true });

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        delete: vi.fn().mockResolvedValue(0),
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        and: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(0),
        }),
        toArray: vi.fn().mockResolvedValue([]),
        delete: vi.fn().mockResolvedValue(0),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      primaryKeys: vi.fn().mockResolvedValue([]),
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(db.gameevents.filter).mockReturnValue({
      primaryKeys: vi.fn().mockResolvedValue([]),
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.gameevents.filter>);

    vi.mocked(db.usereventpresets.where).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    } as unknown as ReturnType<typeof db.usereventpresets.where>);

    vi.mocked(db.syncQueue.put)
      .mockReset()
      .mockResolvedValue(1 as never);
    vi.mocked(db.syncQueue.toArray)
      .mockReset()
      .mockResolvedValue([] as never);
    vi.mocked(db.syncQueue.filter)
      .mockReset()
      .mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
        primaryKeys: vi.fn().mockResolvedValue([]),
      } as never);
    vi.mocked(db.syncQueue.delete).mockReset().mockResolvedValue(undefined);
    vi.mocked(db.syncQueue.bulkDelete).mockReset().mockResolvedValue(undefined);
  });

  it("fetches event definitions from /Matches/{matchId}/event-definitions and persists them to IndexedDB", async () => {
    const mockDefinitions = [
      { id: "def-1", name: "Goal", isPositive: true, isShot: true, score: 2 },
      {
        id: "def-2",
        name: "Turnover",
        isPositive: false,
        isShot: false,
        foulImpact: "PersonalFoul",
        penaltyDurationSeconds: 20,
      },
    ];

    const tournamentId = "t-1";
    const sportId = "sport-1";
    const configId = "cfg-1";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockDefinitions)
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      { id: configId, sportId } as unknown as Awaited<
        ReturnType<typeof sportService.getSportConfigurations>
      >[0],
    ]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(apiClient.get).toHaveBeenCalledWith(
      `/Matches/${matchId}/event-definitions`,
    );
    expect(db.eventdefinitions.bulkPut).toHaveBeenCalledWith([
      {
        id: "def-1",
        sportId: "sport-1",
        name: "Goal",
        shortName: "",
        isPositive: true,
        isShot: true,
        score: 2,
        isCustom: undefined,
        ownerId: null,
      },
      {
        id: "def-2",
        sportId: "sport-1",
        name: "Turnover",
        shortName: "",
        isPositive: false,
        isShot: false,
        score: 0,
        foulImpact: "PersonalFoul",
        penaltyDurationSeconds: 20,
        isCustom: undefined,
        ownerId: null,
      },
    ]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should re-throw network errors directly during match hydration without falling back to test seed", async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error("Network Error"));

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      "Network Error",
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("should NOT issue UncatchMatch DELETE API call or enqueue in syncQueue when discardUnfinishedMatch is called for a completed match with non-null scores and teamId", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: 10,
      guestScore: 8,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(db.syncQueue.put).not.toHaveBeenCalled();
    expect(db.matches.delete).not.toHaveBeenCalled();
  });

  it("should purge pending POST and PUT syncQueue items inside the deletion transaction for the discarded match with exact matchId path boundary, but keep partial matches and DELETE items", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    const pendingQueueItems = [
      { id: 10, endpoint: `/Matches/${matchId}/events`, actionType: "POST" },
      { id: 11, endpoint: `/Matches/${matchId}/anchors`, actionType: "PUT" },
      { id: 12, endpoint: `/Matches/${matchId}0/events`, actionType: "POST" },
      {
        id: 13,
        endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
        actionType: "DELETE",
      },
    ];

    let capturedPredicate:
      | ((item: (typeof pendingQueueItems)[0]) => boolean)
      | undefined;

    vi.mocked(db.syncQueue.filter).mockImplementation(((
      predicate: (item: (typeof pendingQueueItems)[0]) => boolean,
    ) => {
      capturedPredicate = predicate;
      const filtered = pendingQueueItems.filter(predicate);
      return {
        primaryKeys: vi.fn().mockResolvedValue(filtered.map((item) => item.id)),
        toArray: vi.fn().mockResolvedValue(filtered),
      };
    }) as unknown as typeof db.syncQueue.filter);

    await discardUnfinishedMatch(matchId, teamId);

    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      expect.arrayContaining([db.syncQueue]),
      expect.any(Function),
    );
    expect(capturedPredicate).toBeDefined();
    if (capturedPredicate) {
      expect(capturedPredicate(pendingQueueItems[0])).toBe(true);
      expect(capturedPredicate(pendingQueueItems[1])).toBe(true);
      expect(capturedPredicate(pendingQueueItems[2])).toBe(false);
      expect(capturedPredicate(pendingQueueItems[3])).toBe(false);
    }
    expect(db.syncQueue.bulkDelete).toHaveBeenCalledWith([10, 11]);
  });

  it("should fallback to syncQueue and log warning when discardUnfinishedMatch API delete call fails online", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    vi.mocked(apiClient.delete).mockRejectedValueOnce(
      new Error("Server error 500"),
    );
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${teamId}/catch`,
    );
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "Uncatch match API call failed online, fallback to syncQueue:",
      expect.any(Error),
    );
    expect(db.syncQueue.put).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "DELETE",
        endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
        payload: "{}",
      }),
    );
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
    consoleWarnSpy.mockRestore();
  });

  it("should re-throw StaleUserError when discardUnfinishedMatch API delete throws StaleUserError online", async () => {
    vi.mocked(apiClient.delete).mockRejectedValueOnce(new StaleUserError());
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    await expect(discardUnfinishedMatch(matchId, teamId)).rejects.toThrow(
      StaleUserError,
    );
  });

  it("should log error and re-throw in getMatchRecoveryState if database query fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(db.timeanchors.where).mockImplementationOnce(() => {
      throw new Error("IndexedDB read error");
    });

    await expect(getMatchRecoveryState(matchId)).rejects.toThrow(
      "IndexedDB read error",
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `Failed to resolve match recovery state for match '${matchId}':`,
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("should return empty array for recoverRecentActions if matchId is missing or lineups are empty", async () => {
    const result = await recoverRecentActions("");
    expect(result).toEqual([]);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const resultNoLineups = await recoverRecentActions(matchId);
    expect(resultNoLineups).toEqual([]);
  });

  it("should return empty array for recoverRecentActions if no events are found", async () => {
    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ id: "l1", number: 7 }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const result = await recoverRecentActions(matchId);
    expect(result).toEqual([]);
  });

  it("should recover and map recent actions sorted by sequenceNumber and date, without truncation and with periodNumber", async () => {
    const mockLineups = [
      { id: "l1", number: 10 },
      { id: "l2", number: 7 },
    ];

    const mockEvents = Array.from({ length: 12 }, (_, i) => ({
      id: `e-${i}`,
      matchLineupId: i % 2 === 0 ? "l1" : "l2",
      eventDefinitionId: `def-${i % 2}`,
      sequenceNumber: i + 1,
      createdAt: `2026-09-01T10:0${i}:00Z`,
      eventTimestamp: `2026-09-01T10:0${i}:00Z`,
      isLeadToGoal: i === 0,
      isSynced: 1,
      periodNumber: i < 6 ? 1 : 2,
    }));

    const mockDefinitions = [
      { id: "def-0", name: "Goal", isPositive: true },
      { id: "def-1", name: "Foul", ispositive: false },
    ];

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce(mockLineups),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce(mockEvents),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    vi.mocked(db.eventdefinitions.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce(mockDefinitions),
      }),
    } as unknown as ReturnType<typeof db.eventdefinitions.where>);

    const result = await recoverRecentActions(matchId);

    expect(result).toHaveLength(12);
    expect(result[0].id).toBe("e-11");
    expect(result[0].periodNumber).toBe(2);
    expect(result[11].id).toBe("e-0");
    expect(result[11].periodNumber).toBe(1);
    expect(result[0].playerNumber).toBe(7);
    expect(result[0].actionName).toBe("Foul");
    expect(result[0].isPositive).toBe(false);
  });

  it("should catch and log error in recoverRecentActions if database operation fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    vi.mocked(db.matchlineups.where).mockImplementationOnce(() => {
      throw new Error("IndexedDB error in recoverRecentActions");
    });

    const result = await recoverRecentActions(matchId);

    expect(result).toEqual([]);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to recover recent match actions:",
      expect.any(Error),
    );

    consoleErrorSpy.mockRestore();
  });

  it("should skip bulkPut in syncPresence and syncEvents when all items are in pending state", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([{ id: "l1", matchId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "p1", matchLineupId: "l1" }])
      .mockResolvedValueOnce([{ id: "e1", matchLineupId: "l1" }])
      .mockResolvedValueOnce([]);

    vi.mocked(db.transaction).mockImplementation((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(1),
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.playerpresences.filter).mockImplementation((() => {
        return {
          primaryKeys: vi.fn().mockResolvedValue(["p1"]),
        };
      }) as unknown as typeof db.playerpresences.filter);

      vi.mocked(db.gameevents.filter).mockImplementation((() => {
        return {
          primaryKeys: vi.fn().mockResolvedValue(["e1"]),
        };
      }) as unknown as typeof db.gameevents.filter);

      await callback();
    }) as unknown as typeof db.transaction);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.playerpresences.bulkPut).not.toHaveBeenCalled();
    expect(db.gameevents.bulkPut).not.toHaveBeenCalled();
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should return null for checkUnfinishedMatch when IndexedDB matches table is empty", async () => {
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([]);
    const unfinished = await checkUnfinishedMatch("user-1");
    expect(unfinished).toBeNull();
  });

  it("should return null for checkUnfinishedMatch when userId argument is missing or empty", async () => {
    const unfinishedNoUser = await checkUnfinishedMatch();
    expect(unfinishedNoUser).toBeNull();

    const unfinishedEmptyUser = await checkUnfinishedMatch("");
    expect(unfinishedEmptyUser).toBeNull();
    expect(db.matches.toArray).not.toHaveBeenCalled();
  });

  it("should return the first match for checkUnfinishedMatch when IndexedDB contains multiple match drafts", async () => {
    const firstDraft: MatchLookup = {
      id: "m-active-1",
      tournamentId: "t-1",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      scheduledAt: "2026-09-01T10:00:00Z",
      matchNumber: "1",
      venue: "Arena 1",
      temperature: 22,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-09-01T10:00:00Z",
      userId: "user-1",
    };

    const secondDraft: MatchLookup = {
      id: "m-active-2",
      tournamentId: "t-1",
      homeTeamId: "team-3",
      guestTeamId: "team-4",
      scheduledAt: "2026-09-01T12:00:00Z",
      matchNumber: "2",
      venue: "Arena 2",
      temperature: 24,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-09-01T10:30:00Z",
      userId: "user-1",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      firstDraft,
      secondDraft,
    ]);

    const unfinished = await checkUnfinishedMatch("user-1");
    expect(unfinished).toEqual(firstDraft);
  });

  it("should return unfinished match only if it belongs to the authenticated userId", async () => {
    const userAMatch: MatchLookup = {
      id: "m-active-userA",
      tournamentId: "t-1",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      scheduledAt: "2026-09-01T10:00:00Z",
      matchNumber: "1",
      venue: "Arena 1",
      temperature: 22,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-09-01T10:00:00Z",
      userId: "user-A",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([userAMatch]);

    const unfinishedForUserB = await checkUnfinishedMatch("user-B");
    expect(unfinishedForUserB).toBeNull();

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([userAMatch]);
    const unfinishedForUserA = await checkUnfinishedMatch("user-A");
    expect(unfinishedForUserA).toEqual(userAMatch);
  });

  it("should calculate match recovery state from timeanchors and sportconfigurations", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi
          .fn()
          .mockResolvedValueOnce([{ periodNumber: 1 }, { periodNumber: 2 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      configurationId: "cfg-1",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      activePlayersLimit: 5,
    } as never);

    const recoveryState = await getMatchRecoveryState(matchId);
    expect(recoveryState).toEqual({
      recoveredPeriod: 2,
      activePlayersLimit: 5,
    });
  });

  it("should throw error when match record is missing in IndexedDB during getMatchRecoveryState", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce(undefined as never);

    await expect(getMatchRecoveryState(matchId)).rejects.toThrow(
      `Match Recovery Error: Match '${matchId}' or its tournamentId was not found in IndexedDB.`,
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `Failed to resolve match recovery state for match '${matchId}':`,
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("should purge all records associated with a match when discardUnfinishedMatch is called and match is unfinished", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId }]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    await discardUnfinishedMatch(matchId);

    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should NOT delete tournament record from IndexedDB when discardUnfinishedMatch is executed", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      tournamentId: "tourn-shared-999",
      homeScore: null,
      guestScore: null,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
    expect(db.tournaments.delete).not.toHaveBeenCalled();
  });

  it("should issue UncatchMatch DELETE API call when discardUnfinishedMatch is called with teamId online", async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({});
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${teamId}/catch`,
    );
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should enqueue DELETE command into db.syncQueue when offline during discardUnfinishedMatch", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(db.syncQueue.put).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "DELETE",
        endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
        payload: "{}",
      }),
    );
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should NOT delete match or related records if match was completed before discard", async () => {
    const mockDelete = vi.fn().mockResolvedValue(1);

    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: 10,
      guestScore: 8,
    } as never);

    await discardUnfinishedMatch(matchId);

    expect(db.matches.delete).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("successfully fetches server data with team-specific lineup endpoint and writes to IndexedDB with userId and trackedTeamId", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([{ id: "l1", matchId }])
      .mockResolvedValueOnce([{ id: "a1", matchId }])
      .mockResolvedValueOnce([{ id: "p1", matchId }])
      .mockResolvedValueOnce([{ id: "e1", matchId }])
      .mockResolvedValueOnce([{ id: "d1" }]);

    vi.mocked(db.transaction).mockImplementation((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      const mockLineupsDelete = vi.fn().mockResolvedValue(1);
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: mockLineupsDelete,
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      const mockAnchorsDelete = vi.fn().mockResolvedValue(1);
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnValue({ delete: mockAnchorsDelete }),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.playerpresences.filter).mockImplementation(((
        predicate: (p: { matchLineupId: string; isSynced: number }) => boolean,
      ) => {
        const dummyPresences = [
          { matchLineupId: "l1", isSynced: 1 },
          { matchLineupId: "other", isSynced: 0 },
        ];
        const matched = dummyPresences.filter(predicate);
        return {
          primaryKeys: vi.fn().mockResolvedValue(matched.map(() => "dummy-id")),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.playerpresences.filter);

      vi.mocked(db.gameevents.filter).mockImplementation(((
        predicate: (e: { matchLineupId: string; isSynced: number }) => boolean,
      ) => {
        const dummyEvents = [
          { matchLineupId: "l1", isSynced: 1 },
          { matchLineupId: "other", isSynced: 0 },
        ];
        const matched = dummyEvents.filter(predicate);
        return {
          primaryKeys: vi.fn().mockResolvedValue(matched.map(() => "dummy-id")),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.gameevents.filter);

      await callback();
    }) as unknown as typeof db.transaction);

    const result = await hydrateMatchData(
      matchId,
      teamId,
      "user-authenticated",
    );

    expect(result).toEqual({ success: true });
    expect(apiClient.get).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${teamId}/lineup`,
    );
    expect(db.matches.put).toHaveBeenCalledWith({
      id: matchId,
      title: "Match 1",
      userId: "user-authenticated",
      trackedTeamId: teamId,
      isLocalDraft: true,
    });
    expect(db.matchlineups.bulkPut).toHaveBeenCalledWith([
      { id: "l1", matchId },
    ]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("preserves existing local userId and trackedTeamId when userId parameter is omitted during hydration", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      title: "Match 1",
      userId: "existing-owner-id",
    } as never);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.matches.put).toHaveBeenCalledWith({
      id: matchId,
      title: "Match 1",
      userId: "existing-owner-id",
      trackedTeamId: teamId,
      isLocalDraft: true,
    });
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("fetches and stores tournament and sport configuration when match contains tournamentId", async () => {
    const tournamentId = "tourn-789";
    const sportId = "sport-111";
    const configId = "config-999";

    const mockConfig = {
      id: configId,
      sportId,
      periodsCount: 4,
    };

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      mockConfig as unknown as Awaited<
        ReturnType<typeof sportService.getSportConfigurations>
      >[0],
    ]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(apiClient.get).toHaveBeenCalledWith(`/Tournaments/${tournamentId}`);
    expect(sportService.getSportConfigurations).toHaveBeenCalledWith(sportId);
    expect(db.tournaments.put).toHaveBeenCalledWith({
      id: tournamentId,
      sportId,
      configurationId: configId,
    });
    expect(db.sportconfigurations.put).toHaveBeenCalledWith(mockConfig);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("re-throws Hydration Metadata Error when tournament fetch fails", async () => {
    const tournamentId = "tourn-failed";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("Tournament fetch failed 500"));

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      "Hydration Metadata Error: Failed to fetch tournament 'tourn-failed' during hydration: Tournament fetch failed 500",
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws Hydration Metadata Error when tournament response is null", async () => {
    const tournamentId = "tourn-null";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(null);

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      `Hydration Metadata Error: Tournament '${
        tournamentId
      }' returned null during hydration.`,
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws Hydration Metadata Error when sportService.getSportConfigurations request is rejected", async () => {
    const tournamentId = "tourn-789";
    const sportId = "sport-111";
    const configId = "config-999";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockRejectedValueOnce(
      new Error("Network error loading sport configurations"),
    );

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      `Hydration Metadata Error: Failed to fetch sport configurations for sport '${
        sportId
      }': Network error loading sport configurations`,
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws Hydration Metadata Error when tournament is missing required IDs", async () => {
    const tournamentId = "tourn-incomplete";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ id: tournamentId });

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      "Hydration Metadata Error: Tournament 'tourn-incomplete' is missing sportId or configurationId.",
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws Hydration Metadata Error when sport configuration fetch fails or matching config is not found", async () => {
    const tournamentId = "tourn-789";
    const sportId = "sport-111";
    const configId = "config-missing";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([]);

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow(
      "Hydration Metadata Error: SportConfiguration 'config-missing' not found for sport 'sport-111'.",
    );
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("deletes synced presence and event rows for removed lineup IDs when server returns empty lineups", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const mockLineupsDelete = vi.fn().mockResolvedValue(1);
    const mockAnchorsDelete = vi.fn().mockResolvedValue(1);

    const oldLineupId = "old-lineup-id";
    const mockDbPresences = [
      { id: "synced-old-p1", matchLineupId: oldLineupId, isSynced: 1 },
    ];
    const mockDbEvents = [
      { id: "synced-old-e1", matchLineupId: oldLineupId, isSynced: 1 },
    ];

    vi.mocked(db.transaction).mockImplementation((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: mockLineupsDelete,
          toArray: vi.fn().mockResolvedValue([{ id: oldLineupId, matchId }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnValue({ delete: mockAnchorsDelete }),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.playerpresences.filter).mockImplementation(((
        predicate: (p: (typeof mockDbPresences)[0]) => boolean,
      ) => {
        const matched = mockDbPresences.filter(predicate);
        return {
          primaryKeys: vi
            .fn()
            .mockResolvedValue(matched.map((item) => item.id)),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.playerpresences.filter);

      vi.mocked(db.gameevents.filter).mockImplementation(((
        predicate: (e: (typeof mockDbEvents)[0]) => boolean,
      ) => {
        const matched = mockDbEvents.filter(predicate);
        return {
          primaryKeys: vi
            .fn()
            .mockResolvedValue(matched.map((item) => item.id)),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.gameevents.filter);

      await callback();
    }) as unknown as typeof db.transaction);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(mockLineupsDelete).toHaveBeenCalledTimes(1);
    expect(db.playerpresences.bulkDelete).toHaveBeenCalledWith([
      "synced-old-p1",
    ]);
    expect(db.gameevents.bulkDelete).toHaveBeenCalledWith(["synced-old-e1"]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("handles undefined server collections and empty definitions gracefully", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.matches.put).not.toHaveBeenCalled();
    expect(db.eventdefinitions.bulkPut).not.toHaveBeenCalled();
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("executes Dexie filter predicates and handles presence/event bulk operations", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([{ id: "l1", matchId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "p1", matchLineupId: "l1" }])
      .mockResolvedValueOnce([{ id: "e1", matchLineupId: "l1" }])
      .mockResolvedValueOnce([]);

    const mockDbPresences = [
      { id: "synced-p1", matchLineupId: "l1", isSynced: 1 },
      { id: "pending-p1", matchLineupId: "l1", isSynced: 0 },
      { id: "other-p", matchLineupId: "other-l", isSynced: 1 },
    ];

    const mockDbEvents = [
      { id: "synced-e1", matchLineupId: "l1", isSynced: 1 },
      { id: "pending-e1", matchLineupId: "l1", isSynced: 0 },
      { id: "other-e", matchLineupId: "other-l", isSynced: 1 },
    ];

    vi.mocked(db.transaction).mockImplementation((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(1),
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.playerpresences.filter).mockImplementation(((
        predicate: (p: (typeof mockDbPresences)[0]) => boolean,
      ) => {
        const filtered = mockDbPresences.filter(predicate);
        return {
          primaryKeys: vi
            .fn()
            .mockResolvedValue(filtered.map((item) => item.id)),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.playerpresences.filter);

      vi.mocked(db.gameevents.filter).mockImplementation(((
        predicate: (e: (typeof mockDbEvents)[0]) => boolean,
      ) => {
        const filtered = mockDbEvents.filter(predicate);
        return {
          primaryKeys: vi
            .fn()
            .mockResolvedValue(filtered.map((item) => item.id)),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.gameevents.filter);

      await callback();
    }) as unknown as typeof db.transaction);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.playerpresences.bulkDelete).toHaveBeenCalledWith(["synced-p1"]);
    expect(db.gameevents.bulkDelete).toHaveBeenCalledWith(["synced-e1"]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("re-throws 401 or 403 authentication errors to caller", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(
      new Error("API Request failed: 401 Unauthorized"),
    );

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow("401");
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws 403 Forbidden error when message contains 403", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(
      new Error("API Request failed: 403 Forbidden"),
    );

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow("403");
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("re-throws non-Error throwables if they contain 401 or 403", async () => {
    vi.mocked(apiClient.get).mockRejectedValue("401 Unauthorized string error");

    await expect(hydrateMatchData(matchId, teamId)).rejects.toThrow("401");
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("should skip finished matches and return the first unfinished match when IndexedDB contains multiple match rows", async () => {
    const completedMatch = {
      id: "m-completed",
      homeScore: 10,
      guestScore: 8,
      userId: "user-1",
    };
    const activeMatch = {
      id: "m-active",
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    };
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      completedMatch as never,
      activeMatch as never,
    ]);

    const unfinished = await checkUnfinishedMatch("user-1");
    expect(unfinished).toEqual(activeMatch);
  });

  it("should return null when all matches in IndexedDB are marked as finished", async () => {
    const completedMatch1 = {
      id: "m-completed-1",
      homeScore: 10,
      guestScore: 8,
      userId: "user-1",
    };
    const completedMatch2 = {
      id: "m-completed-2",
      homeScore: 5,
      guestScore: 3,
      userId: "user-1",
    };
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      completedMatch1 as never,
      completedMatch2 as never,
    ]);

    const unfinished = await checkUnfinishedMatch("user-1");
    expect(unfinished).toBeNull();
  });

  it("should abort at the pre-write boundary and skip persistence if checkFreshness throws StaleUserError before transaction persistence", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    vi.mocked(db.matches.get).mockResolvedValue(undefined as never);

    const checkFreshnessMock = vi.fn().mockImplementation(() => {
      if (vi.mocked(db.matches.put).mock.calls.length === 0) {
        throw new StaleUserError();
      }
    });

    await expect(
      hydrateMatchData(
        matchId,
        teamId,
        "user-authenticated",
        checkFreshnessMock,
      ),
    ).rejects.toThrow(StaleUserError);

    expect(db.matches.put).not.toHaveBeenCalled();
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("should rely on transaction rollback if checkFreshness throws StaleUserError after persistence", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    vi.mocked(db.matches.get).mockResolvedValue(undefined as never);

    const checkFreshnessMock = vi.fn().mockImplementation(() => {
      if (vi.mocked(db.matches.put).mock.calls.length > 0) {
        throw new StaleUserError(
          "User changed at the final moment of transaction",
        );
      }
    });

    await expect(
      hydrateMatchData(
        matchId,
        teamId,
        "user-authenticated",
        checkFreshnessMock,
      ),
    ).rejects.toThrow(StaleUserError);

    expect(db.matches.put).toHaveBeenCalled();
    expect(db.matches.delete).not.toHaveBeenCalled();
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("rejects hydration when existing local match belongs to a different userId", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      title: "Match 1",
      userId: "user-A",
    } as never);

    await expect(hydrateMatchData(matchId, teamId, "user-B")).rejects.toThrow(
      "Match draft belongs to another user.",
    );

    expect(db.matches.put).not.toHaveBeenCalled();
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("preserves existing local userId and trackedTeamId when userId parameter is empty string during hydration", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, title: "Match 1" })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      title: "Match 1",
      userId: "existing-owner-id",
    } as never);

    const result = await hydrateMatchData(matchId, teamId, "   ");

    expect(result).toEqual({ success: true });
    expect(db.matches.put).toHaveBeenCalledWith({
      id: matchId,
      title: "Match 1",
      userId: "existing-owner-id",
      trackedTeamId: teamId,
      isLocalDraft: true,
    });
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should recover trackedTeamId from syncQueue catch endpoint if missing in match record", async () => {
    const unfinishedMatch: MatchLookup = {
      id: "m-active-legacy",
      tournamentId: "t-1",
      homeTeamId: "team-home",
      guestTeamId: "team-guest",
      scheduledAt: "2026-09-01T10:00:00Z",
      matchNumber: "1",
      venue: "Arena 1",
      temperature: 22,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-09-01T10:00:00Z",
      userId: "user-1",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedMatch as never,
    ]);
    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce([
      {
        id: 1,
        actionType: "POST",
        endpoint: `/Matches/${"m-active-legacy"}/teams/${"team-guest"}/catch`,
        payload: "{}",
      } as never,
    ]);

    const result = await checkUnfinishedMatch("user-1");
    expect(result).toEqual({
      ...unfinishedMatch,
      trackedTeamId: "team-guest",
    });
  });

  it("should recover trackedTeamId from the latest local time anchor before consulting the sync queue", async () => {
    const unfinishedMatch = {
      id: "m-anchor-recovery",
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    };
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedMatch as never,
    ]);
    const anchorEquals = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        {
          id: "a-start",
          matchId: "m-anchor-recovery",
          teamId: "team-home",
          periodNumber: 1,
          type: 0,
          timestamp: "2026-09-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 1,
        },
        {
          id: "a-end",
          matchId: "m-anchor-recovery",
          teamId: " team-guest ",
          periodNumber: 1,
          type: 1,
          timestamp: "2026-09-01T10:08:00Z",
          sequenceNumber: 4,
          isSynced: 0,
        },
        {
          id: "a-no-team",
          matchId: "m-anchor-recovery",
          teamId: "",
          periodNumber: 1,
          type: 2,
          timestamp: "2026-09-01T10:09:00Z",
          sequenceNumber: 5,
          isSynced: 0,
        },
      ]),
    });
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: anchorEquals,
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    const result = await checkUnfinishedMatch("user-1");

    expect(db.timeanchors.where).toHaveBeenCalledWith("matchId");
    expect(anchorEquals).toHaveBeenCalledWith("m-anchor-recovery");
    expect(result).toEqual({
      ...unfinishedMatch,
      trackedTeamId: "team-guest",
    });
    expect(db.syncQueue.toArray).not.toHaveBeenCalled();
  });

  it("should log a failed anchor lookup and fall back to the legacy catch item during checkUnfinishedMatch", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const unfinishedMatch = {
      id: "m-anchor-failure",
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    };
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedMatch as never,
    ]);
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockRejectedValue(new Error("anchor read error")),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);
    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce([
      {
        id: 1,
        actionType: "POST",
        endpoint: "/Matches/m-anchor-failure/teams/team-legacy/catch",
        payload: "{}",
      } as never,
    ]);

    const result = await checkUnfinishedMatch("user-1");

    expect(result?.trackedTeamId).toBe("team-legacy");
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to recover trackedTeamId for local match:",
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("should prioritize explicit trackedTeamId or selectedTeamId over syncQueue fallback", async () => {
    const unfinishedMatch = {
      id: "m-active-explicit",
      homeScore: null,
      guestScore: null,
      userId: "user-1",
      trackedTeamId: "team-explicit",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedMatch as never,
    ]);

    const result = await checkUnfinishedMatch("user-1");
    expect(result).toEqual({
      ...unfinishedMatch,
      trackedTeamId: "team-explicit",
    });
    expect(db.syncQueue.toArray).not.toHaveBeenCalled();
  });

  it("should recover correct guest teamId from syncQueue when discarding match without explicit team selection", async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({});
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      homeTeamId: "team-home-111",
      guestTeamId: "team-guest-999",
    } as never);

    const pendingQueueItems = [
      {
        id: 1,
        actionType: "POST",
        endpoint: `/Matches/${matchId}/teams/${"team-guest-999"}/catch`,
        payload: "{}",
      },
    ];

    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce(
      pendingQueueItems as never,
    );
    vi.mocked(db.syncQueue.filter).mockImplementation(((
      predicate: (item: (typeof pendingQueueItems)[0]) => boolean,
    ) => {
      const filtered = pendingQueueItems.filter(predicate);
      return {
        primaryKeys: vi.fn().mockResolvedValue(filtered.map((item) => item.id)),
        toArray: vi.fn().mockResolvedValue(filtered),
      };
    }) as unknown as typeof db.syncQueue.filter);

    vi.mocked(db.syncQueue.put).mockResolvedValueOnce(2 as never);

    await discardUnfinishedMatch(matchId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${"team-guest-999"}/catch`,
    );
    expect(db.syncQueue.put).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "DELETE",
        endpoint: `/Matches/${matchId}/teams/${"team-guest-999"}/catch`,
      }),
    );
    expect(db.syncQueue.bulkDelete).toHaveBeenCalledWith([1]);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(2);
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should uncatch the team recovered from local time anchors when discarding without explicit team selection", async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({});
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      homeTeamId: "team-home-111",
      guestTeamId: "team-guest-999",
    } as never);
    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "anchor-guest-start",
            matchId,
            teamId: "team-guest-999",
            periodNumber: 1,
            type: 0,
            timestamp: "2026-09-01T10:00:00Z",
            sequenceNumber: 1,
            isSynced: 0,
          },
        ]),
        delete: vi.fn().mockResolvedValue(1),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    await discardUnfinishedMatch(matchId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/team-guest-999/catch`,
    );
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should preserve explicit team selection during discardUnfinishedMatch and skip syncQueue lookup", async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({});
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      homeTeamId: "team-home-111",
      guestTeamId: "team-guest-999",
    } as never);

    await discardUnfinishedMatch(matchId, "team-home-111");

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${"team-home-111"}/catch`,
    );
    expect(db.syncQueue.toArray).toHaveBeenCalledTimes(1);
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should preserve trackedTeamId in IndexedDB during match hydration", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        id: matchId,
        homeTeamId: "team-home-1",
        guestTeamId: "team-guest-2",
      })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await hydrateMatchData(matchId, "team-guest-2", "user-1");

    expect(db.matches.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: matchId,
        trackedTeamId: "team-guest-2",
      }),
    );
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should catch and log error when the legacy catch-item lookup fails during checkUnfinishedMatch team recovery", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const unfinishedLegacyMatch = {
      id: "m-legacy-1",
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedLegacyMatch as never,
    ]);
    vi.mocked(db.syncQueue.toArray).mockRejectedValueOnce(
      new Error("syncQueue read error"),
    );

    const result = await checkUnfinishedMatch("user-1");

    expect(result).toEqual({
      ...unfinishedLegacyMatch,
      trackedTeamId: undefined,
    });
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to recover trackedTeamId for local match:",
      expect.any(Error),
    );

    consoleErrorSpy.mockRestore();
  });

  it("should NOT issue uncatch DELETE API call when discarding unfinished match without explicit team selection or syncQueue catch item", async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({});
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      homeTeamId: "team-home-default",
      guestTeamId: "team-guest-default",
    } as never);

    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce([]);

    await discardUnfinishedMatch(matchId);

    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should throw error when tournament sportconfiguration has non-positive activePlayersLimit during getMatchRecoveryState", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      configurationId: "cfg-invalid-limit",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-invalid-limit",
      activePlayersLimit: 0,
    } as never);

    await expect(getMatchRecoveryState(matchId)).rejects.toThrow(
      "Match Recovery Error: SportConfiguration 'cfg-invalid-limit' was not found or has an invalid activePlayersLimit.",
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `Failed to resolve match recovery state for match '${matchId}':`,
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("should throw error when activePlayersLimit is absent during getMatchRecoveryState", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      configurationId: "cfg-missing-limit",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-missing-limit",
    } as never);

    await expect(getMatchRecoveryState(matchId)).rejects.toThrow(
      "Match Recovery Error: SportConfiguration 'cfg-missing-limit' was not found or has an invalid activePlayersLimit.",
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `Failed to resolve match recovery state for match '${matchId}':`,
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("should ignore DELETE items and select team from POST catch item when recovering trackedTeamId from syncQueue", async () => {
    const unfinishedMatch: MatchLookup = {
      id: "m-active-legacy",
      tournamentId: "t-1",
      homeTeamId: "team-home",
      guestTeamId: "team-guest",
      scheduledAt: "2026-09-01T10:00:00Z",
      matchNumber: "1",
      venue: "Arena 1",
      temperature: 22,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-09-01T10:00:00Z",
      userId: "user-1",
    };

    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      unfinishedMatch as never,
    ]);
    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce([
      {
        id: 1,
        actionType: "DELETE",
        endpoint: `/Matches/${"m-active-legacy"}/teams/${"team-home"}/catch`,
        payload: "{}",
      } as never,
      {
        id: 2,
        actionType: "POST",
        endpoint: `/Matches/${"m-active-legacy"}/teams/${"team-guest"}/catch`,
        payload: "{}",
      } as never,
    ]);

    const result = await checkUnfinishedMatch("user-1");
    expect(result).toEqual({
      ...unfinishedMatch,
      trackedTeamId: "team-guest",
    });
  });

  it("should not dispatch API delete or leave DELETE item queued when transaction rolls back during discard", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    let queueState: unknown[] = [];

    vi.mocked(db.syncQueue.put).mockImplementation(((item: unknown) => {
      queueState.push(item);
      return Promise.resolve(1);
    }) as unknown as typeof db.syncQueue.put);

    vi.mocked(db.syncQueue.toArray).mockImplementation((() => {
      return Promise.resolve(queueState);
    }) as unknown as typeof db.syncQueue.toArray);

    vi.mocked(db.transaction).mockImplementationOnce((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      const snapshot = [...queueState];
      try {
        await callback();
        throw new Error("Dexie write transaction failure");
      } catch (err) {
        queueState = snapshot;
        throw err;
      }
    }) as unknown as typeof db.transaction);

    await expect(discardUnfinishedMatch(matchId, teamId)).rejects.toThrow(
      "Dexie write transaction failure",
    );

    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(await db.syncQueue.toArray()).toEqual([]);
  });

  it("should not stage or send uncatch DELETE if match is completed at transaction check time", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: 3,
      guestScore: 2,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(db.syncQueue.put).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(db.matches.delete).not.toHaveBeenCalled();
  });

  it("purges local entities with terminal isSynced = -1 status alongside isSynced = 1 during hydration", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([{ id: "l1", matchId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const mockDbEvents = [
      { id: "terminal-e1", matchLineupId: "l1", isSynced: -1 },
      { id: "synced-e2", matchLineupId: "l1", isSynced: 1 },
      { id: "pending-e3", matchLineupId: "l1", isSynced: 0 },
    ];

    vi.mocked(db.transaction).mockImplementation((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(1),
          toArray: vi.fn().mockResolvedValue([{ id: "l1", matchId }]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.gameevents.filter).mockImplementation(((
        predicate: (e: (typeof mockDbEvents)[0]) => boolean,
      ) => {
        const filtered = mockDbEvents.filter(predicate);
        return {
          primaryKeys: vi
            .fn()
            .mockResolvedValue(filtered.map((item) => item.id)),
          toArray: vi.fn().mockResolvedValue([]),
        };
      }) as unknown as typeof db.gameevents.filter);

      await callback();
    }) as unknown as typeof db.transaction);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.gameevents.bulkDelete).toHaveBeenCalledWith([
      "terminal-e1",
      "synced-e2",
    ]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should purge staged syncQueue item and not leave in queue when discardUnfinishedMatch API delete fails online with unrecoverable status (e.g., 404)", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    const err404 = new Error("Not Found") as Error & { status?: number };
    err404.status = 404;

    vi.mocked(apiClient.delete).mockRejectedValueOnce(err404);
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/Matches/${matchId}/teams/${teamId}/catch`,
    );
    expect(db.syncQueue.put).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "DELETE",
        endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
      }),
    );
    expect(db.syncQueue.delete).toHaveBeenCalledWith(1);
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("failed online with unrecoverable status (404)"),
      err404,
    );
    consoleWarnSpy.mockRestore();
  });

  it("should abort dispatching online uncatch and return early when checkFreshness throws StaleUserError post-transaction in discardUnfinishedMatch", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    let freshnessCallCount = 0;
    const checkFreshnessMock = vi.fn().mockImplementation(() => {
      freshnessCallCount++;
      if (freshnessCallCount === 4) {
        throw new StaleUserError();
      }
    });

    await discardUnfinishedMatch(matchId, teamId, checkFreshnessMock);

    expect(checkFreshnessMock).toHaveBeenCalledTimes(4);
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should NOT delete match or stage uncatch if userId argument does not match match.userId", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      userId: "owner-user-1",
    } as never);

    await discardUnfinishedMatch(
      matchId,
      teamId,
      undefined,
      "different-user-2",
    );

    expect(db.matches.delete).not.toHaveBeenCalled();
    expect(db.syncQueue.put).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("should abort transaction and skip mutations if checkFreshness throws StaleUserError after team resolution but before record mutations", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    } as never);

    let freshnessCallCount = 0;
    const checkFreshnessMock = vi.fn().mockImplementation(() => {
      freshnessCallCount++;
      if (freshnessCallCount === 2) {
        throw new StaleUserError(
          "User account changed during resolveEffectiveTeamId",
        );
      }
    });

    await expect(
      discardUnfinishedMatch(matchId, teamId, checkFreshnessMock, "user-1"),
    ).rejects.toThrow(StaleUserError);

    expect(db.syncQueue.put).not.toHaveBeenCalled();
    expect(db.matches.delete).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("should abort transaction and rollback if checkFreshness throws StaleUserError immediately after deleteLocalMatchEntities", async () => {
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
      userId: "user-1",
    } as never);

    let freshnessCallCount = 0;
    const checkFreshnessMock = vi.fn().mockImplementation(() => {
      freshnessCallCount++;
      if (freshnessCallCount === 3) {
        throw new StaleUserError(
          "User account changed right after deleting local match entities",
        );
      }
    });

    await expect(
      discardUnfinishedMatch(matchId, teamId, checkFreshnessMock, "user-1"),
    ).rejects.toThrow(StaleUserError);

    expect(checkFreshnessMock).toHaveBeenCalledTimes(3);
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("persists empty event definitions array to replace sport definitions when server returns empty definitions", async () => {
    const tournamentId = "t-1";
    const sportId = "sport-1";
    const configId = "cfg-1";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      { id: configId, sportId } as unknown as Awaited<
        ReturnType<typeof sportService.getSportConfigurations>
      >[0],
    ]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.eventdefinitions.bulkPut).toHaveBeenCalledWith([]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("persists event definitions using tournament.sportId fallback when sportConfig omits sportId", async () => {
    const mockDefinitions = [{ id: "def-1", name: "Goal", isPositive: true }];

    const tournamentId = "t-fallback-1";
    const sportId = "sport-tournament-id";
    const configId = "cfg-no-sport-id";

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockDefinitions)
      .mockResolvedValueOnce({
        id: tournamentId,
        sportId,
        configurationId: configId,
      });

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      { id: configId } as unknown as Awaited<
        ReturnType<typeof sportService.getSportConfigurations>
      >[0],
    ]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.eventdefinitions.bulkPut).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "def-1",
        sportId: "sport-tournament-id",
        name: "Goal",
      }),
    ]);
    expect(store.dispatch).toHaveBeenCalledWith(incrementHydrationVersion());
  });

  it("should return early in deleteLocalMatchEntitiesForUser when userId is empty or missing", async () => {
    await deleteLocalMatchEntitiesForUser("m-1", "");
    await deleteLocalMatchEntitiesForUser("m-1", "   ");
    await deleteLocalMatchEntitiesForUser("m-1", undefined);

    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("should not delete entities in deleteLocalMatchEntitiesForUser if match belongs to another user", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "m-1",
      userId: "user-owner",
    } as never);

    await deleteLocalMatchEntitiesForUser("m-1", "user-other");

    expect(db.matches.delete).not.toHaveBeenCalled();
  });

  it("should delete local match entities in deleteLocalMatchEntitiesForUser when userId matches", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "m-1",
      userId: "user-owner",
    } as never);

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ id: "l-1" }]),
        delete: vi.fn().mockResolvedValue(1),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    await deleteLocalMatchEntitiesForUser("m-1", "user-owner");

    expect(db.matches.delete).toHaveBeenCalledWith("m-1");
  });

  it("should successfully hydrate match data when match has no tournamentId", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await hydrateMatchData(matchId, teamId);

    expect(result).toEqual({ success: true });
    expect(db.tournaments.put).not.toHaveBeenCalled();
    expect(db.sportconfigurations.put).not.toHaveBeenCalled();
  });

  it("should catch and log error when tracked team recovery fails during discardUnfinishedMatch", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    vi.mocked(db.syncQueue.toArray).mockRejectedValueOnce(
      new Error("syncQueue discard error"),
    );

    await discardUnfinishedMatch(matchId);

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to recover trackedTeamId for local match:",
      expect.any(Error),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("should handle syncQueue catchItem without team segment in checkUnfinishedMatch", async () => {
    vi.mocked(db.matches.toArray).mockResolvedValueOnce([
      { id: "m-1", homeScore: null, guestScore: null, userId: "u-1" } as never,
    ]);

    vi.mocked(db.syncQueue.toArray).mockResolvedValueOnce([
      {
        actionType: "POST",
        endpoint: "/Matches/m-1/teams//catch",
      } as never,
    ]);

    const result = await checkUnfinishedMatch("u-1");
    expect(result?.trackedTeamId).toBeUndefined();
  });

  it("should re-throw StaleUserError during dispatchUncatchPostCommit in discardUnfinishedMatch", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    vi.mocked(apiClient.delete).mockRejectedValueOnce(
      new StaleUserError("Stale user during uncatch"),
    );

    await expect(discardUnfinishedMatch(matchId, teamId)).rejects.toThrow(
      StaleUserError,
    );
  });

  it("should execute timeanchors, presences, and gameevents Dexie filter lambdas during hydration", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([{ id: "l1", matchId }])
      .mockResolvedValueOnce([{ id: "a1", matchId, isSynced: 1 }])
      .mockResolvedValueOnce([{ id: "p1", matchLineupId: "l1", isSynced: 1 }])
      .mockResolvedValueOnce([{ id: "e1", matchLineupId: "l1", isSynced: 1 }])
      .mockResolvedValueOnce([]);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        and: vi
          .fn()
          .mockImplementation(
            (predicate: (a: { isSynced: number }) => boolean) => {
              predicate({ isSynced: 1 });
              predicate({ isSynced: -1 });
              predicate({ isSynced: 0 });
              return { delete: vi.fn().mockResolvedValue(1) };
            },
          ),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.playerpresences.filter).mockImplementation(((
      predicate: (p: { matchLineupId: string; isSynced: number }) => boolean,
    ) => {
      predicate({ matchLineupId: "l1", isSynced: 1 });
      predicate({ matchLineupId: "l1", isSynced: -1 });
      predicate({ matchLineupId: "l1", isSynced: 0 });
      predicate({ matchLineupId: "other", isSynced: 1 });
      return {
        primaryKeys: vi.fn().mockResolvedValue(["p1"]),
        toArray: vi.fn().mockResolvedValue([]),
      };
    }) as unknown as typeof db.playerpresences.filter);

    vi.mocked(db.gameevents.filter).mockImplementation(((
      predicate: (e: { matchLineupId: string; isSynced: number }) => boolean,
    ) => {
      predicate({ matchLineupId: "l1", isSynced: 1 });
      predicate({ matchLineupId: "l1", isSynced: -1 });
      predicate({ matchLineupId: "l1", isSynced: 0 });
      predicate({ matchLineupId: "other", isSynced: 1 });
      return {
        primaryKeys: vi.fn().mockResolvedValue(["e1"]),
        toArray: vi.fn().mockResolvedValue([]),
      };
    }) as unknown as typeof db.gameevents.filter);

    const result = await hydrateMatchData(matchId, teamId);
    expect(result).toEqual({ success: true });
  });

  it("should include usereventpresets in transaction tables array during match hydration", async () => {
    const transactionSpy = vi.spyOn(db, "transaction");

    await hydrateMatchData("match-123", "team-456", "user-1");

    expect(transactionSpy).toHaveBeenCalledWith(
      "rw",
      expect.arrayContaining([db.usereventpresets]),
      expect.any(Function),
    );
  });

  it("should preserve staged DELETE item in syncQueue when offline during discardUnfinishedMatch", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    vi.mocked(db.matches.get).mockResolvedValue({
      id: matchId,
      homeScore: null,
      guestScore: null,
    } as never);

    const stagedDeleteQueueItem = {
      id: 99,
      endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
      actionType: "DELETE",
    };

    vi.mocked(db.syncQueue.toArray).mockResolvedValue([
      stagedDeleteQueueItem,
    ] as never);
    vi.mocked(db.syncQueue.put).mockResolvedValueOnce(99 as never);

    await discardUnfinishedMatch(matchId, teamId);

    expect(db.syncQueue.put).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "DELETE",
        endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
      }),
    );
    expect(db.syncQueue.bulkDelete).not.toHaveBeenCalledWith([99]);
    expect(db.matches.delete).toHaveBeenCalledWith(matchId);
  });

  it("should trigger background shotMap refresh merging with cached config without blocking match recovery resolution", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "cfg-1",
      activePlayersLimit: 6,
      playground: "<svg>Cached Field SVG</svg>",
      shotMap: null,
    } as never);

    let resolveApiCall!: (value: unknown) => void;
    const pendingPromise = new Promise((resolve) => {
      resolveApiCall = resolve;
    });

    vi.mocked(sportService.getSportConfigurations).mockReturnValueOnce(
      pendingPromise as never,
    );

    // Verify recovery state resolves immediately despite pending API call
    const recoveryStatePromise = getMatchRecoveryState(matchId);
    const recoveryState = await recoveryStatePromise;

    expect(recoveryState).toEqual({
      recoveredPeriod: 1,
      activePlayersLimit: 6,
      refreshPromise: expect.any(Promise),
    });
    expect(sportService.getSportConfigurations).toHaveBeenCalledWith("sport-1");
    expect(db.sportconfigurations.put).not.toHaveBeenCalled();

    // Resolve API promise and verify IndexedDB background update merges playground from cache
    const mockFreshConfig = {
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      playground: null,
      shotMap: "<svg>Goal SVG</svg>",
    };
    resolveApiCall([mockFreshConfig]);
    await pendingPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(db.sportconfigurations.put).toHaveBeenCalledWith({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      playground: "<svg>Cached Field SVG</svg>",
      shotMap: "<svg>Goal SVG</svg>",
    });
  });

  it("should ignore API errors during shotMap refresh in getMatchRecoveryState and complete recovery", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      activePlayersLimit: 7,
      shotMap: null,
    } as never);

    vi.mocked(sportService.getSportConfigurations).mockRejectedValueOnce(
      new Error("Network Error"),
    );

    const recoveryState = await getMatchRecoveryState(matchId);

    expect(recoveryState).toEqual({
      recoveredPeriod: 1,
      activePlayersLimit: 7,
      refreshPromise: expect.any(Promise),
    });
    expect(db.sportconfigurations.put).not.toHaveBeenCalled();
  });

  it("should not call API for shotMap refresh if cached config already has shotMap and maxPersonalFouls is defined", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      activePlayersLimit: 6,
      maxPersonalFouls: null,
      shotMap: "<svg>Existing SVG</svg>",
    } as never);

    await getMatchRecoveryState(matchId);

    expect(sportService.getSportConfigurations).not.toHaveBeenCalled();
    expect(db.sportconfigurations.put).not.toHaveBeenCalled();
  });

  it("should throw error when activePlayersLimit is NaN or Infinity during getMatchRecoveryState", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      configurationId: "cfg-nan",
    } as never);

    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-nan",
      activePlayersLimit: Number.NaN,
    } as never);

    await expect(getMatchRecoveryState(matchId)).rejects.toThrow(
      "Match Recovery Error: SportConfiguration 'cfg-nan' was not found or has an invalid activePlayersLimit.",
    );

    consoleErrorSpy.mockRestore();
  });

  it("should perform atomic background refresh and preserve concurrent hydration updates written before background transaction", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);

    // 1st get: Initial read during getMatchRecoveryState sees missing shotMap (periodsCount: 4)
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      periodsCount: 4,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    // 2nd get: Interleaved write happens before background transaction runs, so atomic read inside transaction sees periodsCount: 8
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      periodsCount: 8,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    let resolveApiCall!: (value: unknown) => void;
    const pendingPromise = new Promise((resolve) => {
      resolveApiCall = resolve;
    });

    vi.mocked(sportService.getSportConfigurations).mockReturnValueOnce(
      pendingPromise as never,
    );

    await getMatchRecoveryState(matchId);

    // Remote background API fetch resolves with older periodsCount: 4
    const mockStaleRemoteConfig = {
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      periodsCount: 4,
      playground: "<svg>Remote Field</svg>",
      shotMap: "<svg>Remote ShotMap</svg>",
    };

    resolveApiCall([mockStaleRemoteConfig]);
    await pendingPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Verify atomic transaction was opened on sportconfigurations
    expect(db.transaction).toHaveBeenCalledWith(
      "rw",
      db.sportconfigurations,
      expect.any(Function),
    );

    // Verify put preserves the interleaved hydration record (periodsCount: 8) read inside the transaction
    expect(db.sportconfigurations.put).toHaveBeenCalledWith({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 6,
      periodsCount: 8,
      playground: "<svg>Cached Field</svg>",
      shotMap: "<svg>Remote ShotMap</svg>",
    });
  });

  it("should overwrite stale cached maxPersonalFouls with fresh remote maxPersonalFouls during background config refresh", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);

    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      maxPersonalFouls: 5,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      {
        id: "cfg-1",
        sportId: "sport-1",
        activePlayersLimit: 7,
        maxPersonalFouls: 3,
        playground: null,
        shotMap: "<svg>Goal SVG</svg>",
      } as never,
    ]);

    const recoveryState = await getMatchRecoveryState(matchId);
    expect(recoveryState.maxPersonalFouls).toBe(5);
    expect(recoveryState.refreshPromise).toBeDefined();

    const refreshedConfig = await recoveryState.refreshPromise;
    expect(refreshedConfig?.maxPersonalFouls).toBe(3);

    expect(db.sportconfigurations.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "cfg-1",
        maxPersonalFouls: 3,
      }),
    );
  });

  it("should NOT overwrite a newer cached maxPersonalFouls updated concurrently while background config refresh is in flight", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);

    // 1st get (pre-request): maxPersonalFouls is 5
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      maxPersonalFouls: 5,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    // 2nd get (inside transaction after concurrent update): maxPersonalFouls was concurrently updated to 4
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      maxPersonalFouls: 4,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      {
        id: "cfg-1",
        sportId: "sport-1",
        activePlayersLimit: 7,
        maxPersonalFouls: 3,
        playground: null,
        shotMap: "<svg>Goal SVG</svg>",
      } as never,
    ]);

    const recoveryState = await getMatchRecoveryState(matchId);
    const refreshedConfig = await recoveryState.refreshPromise;

    expect(refreshedConfig?.maxPersonalFouls).toBe(4);
    expect(db.sportconfigurations.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "cfg-1",
        maxPersonalFouls: 4,
        shotMap: "<svg>Goal SVG</svg>",
      }),
    );
  });

  it("should NOT restore remote maxPersonalFouls via spread if a concurrent update replaced the cached record with one omitting maxPersonalFouls", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);

    // 1st get (pre-request): maxPersonalFouls is 5
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      maxPersonalFouls: 5,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    // 2nd get (inside transaction): concurrent update replaced record with one omitting maxPersonalFouls
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      playground: "<svg>Cached Field</svg>",
      shotMap: null,
    } as never);

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      {
        id: "cfg-1",
        sportId: "sport-1",
        activePlayersLimit: 7,
        maxPersonalFouls: 3,
        playground: null,
        shotMap: "<svg>Goal SVG</svg>",
      } as never,
    ]);

    const recoveryState = await getMatchRecoveryState(matchId);
    const refreshedConfig = await recoveryState.refreshPromise;

    expect(refreshedConfig?.maxPersonalFouls).toBeUndefined();
    expect(db.sportconfigurations.put).toHaveBeenCalledWith({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      playground: "<svg>Cached Field</svg>",
      shotMap: "<svg>Goal SVG</svg>",
    });
  });

  it("should trigger background config refresh when cached config already has shotMap but maxPersonalFouls is undefined", async () => {
    vi.mocked(db.timeanchors.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 1 }]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: matchId,
      tournamentId: "t-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "t-1",
      sportId: "sport-1",
      configurationId: "cfg-1",
    } as never);

    // Cached config has shotMap, but maxPersonalFouls is omitted (undefined)
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "cfg-1",
      sportId: "sport-1",
      activePlayersLimit: 7,
      playground: "<svg>Cached Field</svg>",
      shotMap: "<svg>Existing ShotMap</svg>",
    } as never);

    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      {
        id: "cfg-1",
        sportId: "sport-1",
        activePlayersLimit: 7,
        maxPersonalFouls: 3,
        playground: "<svg>Cached Field</svg>",
        shotMap: "<svg>Existing ShotMap</svg>",
      } as never,
    ]);

    const recoveryState = await getMatchRecoveryState(matchId);
    expect(recoveryState.maxPersonalFouls).toBeUndefined();
    expect(recoveryState.refreshPromise).toBeDefined();

    const refreshedConfig = await recoveryState.refreshPromise;
    expect(refreshedConfig?.maxPersonalFouls).toBe(3);
  });

  it("should preserve local creation-time foulImpact and penaltyDurationSeconds snapshots during event hydration when server payload omits them", async () => {
    const existingLocalEvents = [
      {
        id: "ev-synced-1",
        matchLineupId: "l-1",
        eventDefinitionId: "def-ex",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:01:00.000Z",
        isLeadToGoal: false,
        locationX: null,
        locationY: null,
        shotLocationX: null,
        shotLocationY: null,
        foulImpact: "PersonalFoul",
        penaltyDurationSeconds: 20,
        createdAt: "2026-11-20T10:01:00.000Z",
        sequenceNumber: 1,
        isSynced: 1,
      },
      {
        id: "ev-synced-2",
        matchLineupId: "l-1",
        eventDefinitionId: "def-plain",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:02:00.000Z",
        isLeadToGoal: false,
        locationX: null,
        locationY: null,
        shotLocationX: null,
        shotLocationY: null,
        foulImpact: "None",
        penaltyDurationSeconds: null,
        createdAt: "2026-11-20T10:02:00.000Z",
        sequenceNumber: 2,
        isSynced: 1,
      },
    ];

    // Server payload omits foulImpact and penaltyDurationSeconds on ev-synced-1,
    // and provides explicit values on ev-synced-3
    const serverEvents = [
      {
        id: "ev-synced-1",
        matchLineupId: "l-1",
        eventDefinitionId: "def-ex",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:01:00.000Z",
        isLeadToGoal: false,
      },
      {
        id: "ev-synced-2",
        matchLineupId: "l-1",
        eventDefinitionId: "def-plain",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:02:00.000Z",
        isLeadToGoal: false,
      },
      {
        id: "ev-synced-3",
        matchLineupId: "l-1",
        eventDefinitionId: "def-brutality",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:03:00.000Z",
        isLeadToGoal: false,
        foulImpact: "DisqualificationWithSub",
        penaltyDurationSeconds: 240,
      },
    ];

    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId })
      .mockResolvedValueOnce([{ id: "l-1", matchId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(serverEvents)
      .mockResolvedValueOnce([]);

    vi.mocked(db.gameevents.filter)
      .mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce(existingLocalEvents),
        primaryKeys: vi
          .fn()
          .mockResolvedValueOnce(["ev-synced-1", "ev-synced-2"]),
      } as unknown as ReturnType<typeof db.gameevents.filter>)
      .mockReturnValueOnce({
        primaryKeys: vi.fn().mockResolvedValueOnce([]),
        toArray: vi.fn().mockResolvedValueOnce([]),
      } as unknown as ReturnType<typeof db.gameevents.filter>);

    await hydrateMatchData(matchId, teamId);

    expect(db.gameevents.bulkDelete).toHaveBeenCalledWith([
      "ev-synced-1",
      "ev-synced-2",
    ]);
    expect(db.gameevents.bulkPut).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "ev-synced-1",
        foulImpact: "PersonalFoul",
        penaltyDurationSeconds: 20,
        isSynced: 1,
      }),
      expect.objectContaining({
        id: "ev-synced-2",
        foulImpact: "None",
        penaltyDurationSeconds: null,
        isSynced: 1,
      }),
      expect.objectContaining({
        id: "ev-synced-3",
        foulImpact: "DisqualificationWithSub",
        penaltyDurationSeconds: 240,
        isSynced: 1,
      }),
    ]);
  });
  describe("team-scoped time anchors", () => {
    const guestTeamId = "team-guest-789";

    const mockHydrationResponses = (anchors: unknown[]) => {
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({ id: matchId })
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(anchors)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
    };

    it("should request anchors with an encoded ?teamId= query parameter", async () => {
      mockHydrationResponses([]);
      const unsafeTeamId = "team/guest 1";

      await hydrateMatchData(matchId, unsafeTeamId);

      expect(apiClient.get).toHaveBeenCalledWith(
        `/Matches/${matchId}/anchors?teamId=team%2Fguest%201`,
      );
      expect(apiClient.get).not.toHaveBeenCalledWith(
        `/Matches/${matchId}/anchors`,
      );
    });

    it("should replace only the active team's synced anchors and stamp teamId on persisted rows", async () => {
      mockHydrationResponses([
        {
          id: "guest-a1",
          matchId,
          teamId: guestTeamId,
          periodNumber: 1,
          type: 0,
          timestamp: "2026-09-03T10:00:00.000Z",
          sequenceNumber: 1,
        },
        {
          id: "legacy-a2",
          matchId,
          periodNumber: 1,
          type: 1,
          timestamp: "2026-09-03T10:20:00.000Z",
          sequenceNumber: 2,
        },
        {
          id: "home-a3",
          matchId,
          teamId,
          periodNumber: 1,
          type: 0,
          timestamp: "2026-09-03T11:00:00.000Z",
          sequenceNumber: 3,
        },
      ]);

      const keptStatuses: number[] = [];
      const equalsMock = vi.fn().mockReturnValue({
        and: vi
          .fn()
          .mockImplementation(
            (predicate: (a: { isSynced: number }) => boolean) => {
              [1, -1, 0].forEach((isSynced) => {
                if (!predicate({ isSynced })) keptStatuses.push(isSynced);
              });
              return { delete: vi.fn().mockResolvedValue(1) };
            },
          ),
      });
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: equalsMock,
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      await hydrateMatchData(matchId, guestTeamId);

      expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      expect(db.timeanchors.where).not.toHaveBeenCalledWith("matchId");
      expect(equalsMock).toHaveBeenCalledWith([matchId, guestTeamId]);
      expect(keptStatuses).toEqual([0]);
      expect(db.timeanchors.bulkPut).toHaveBeenCalledWith([
        expect.objectContaining({
          id: "guest-a1",
          teamId: guestTeamId,
          isSynced: 1,
        }),
        expect.objectContaining({
          id: "legacy-a2",
          teamId: guestTeamId,
          isSynced: 1,
        }),
      ]);
    });

    it("should recover the period strictly from the requested team's anchors", async () => {
      const equalsMock = vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 2 }]),
      });
      vi.mocked(db.timeanchors.where).mockReturnValueOnce({
        equals: equalsMock,
      } as unknown as ReturnType<typeof db.timeanchors.where>);
      vi.mocked(db.matches.get).mockResolvedValueOnce({
        id: matchId,
        tournamentId: "t-1",
      } as never);
      vi.mocked(db.tournaments.get).mockResolvedValueOnce({
        id: "t-1",
        configurationId: "cfg-1",
      } as never);
      vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
        id: "cfg-1",
        activePlayersLimit: 6,
      } as never);

      const recoveryState = await getMatchRecoveryState(matchId, guestTeamId);

      expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      expect(equalsMock).toHaveBeenCalledWith([matchId, guestTeamId]);
      expect(recoveryState.recoveredPeriod).toBe(2);
    });

    it("should fall back to match-wide period recovery when teamId is omitted", async () => {
      const equalsMock = vi.fn().mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValueOnce([{ periodNumber: 3 }]),
      });
      vi.mocked(db.timeanchors.where).mockReturnValueOnce({
        equals: equalsMock,
      } as unknown as ReturnType<typeof db.timeanchors.where>);
      vi.mocked(db.matches.get).mockResolvedValueOnce({
        id: matchId,
        tournamentId: "t-1",
      } as never);
      vi.mocked(db.tournaments.get).mockResolvedValueOnce({
        id: "t-1",
        configurationId: "cfg-1",
      } as never);
      vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
        id: "cfg-1",
        activePlayersLimit: 6,
      } as never);

      const recoveryState = await getMatchRecoveryState(matchId);

      expect(db.timeanchors.where).toHaveBeenCalledWith("matchId");
      expect(equalsMock).toHaveBeenCalledWith(matchId);
      expect(recoveryState.recoveredPeriod).toBe(3);
    });

    it("should map OpenAPI TimeAnchorType string values and keep local sequence and sync metadata out of the payload", async () => {
      const responses: TimeAnchorResponse[] = [
        {
          id: "g-start",
          matchId,
          teamId: guestTeamId,
          periodNumber: 1,
          type: "PeriodStart",
          timestamp: "2026-09-03T10:00:00.000Z",
        },
        {
          id: "g-stop",
          matchId,
          teamId: guestTeamId,
          periodNumber: 1,
          type: "StoppageStart",
          timestamp: "2026-09-03T10:05:00.000Z",
        },
        {
          id: "g-resume",
          matchId,
          teamId: guestTeamId,
          periodNumber: 1,
          type: "StoppageEnd",
          timestamp: "2026-09-03T10:06:00.000Z",
        },
        {
          id: "g-end",
          matchId,
          teamId: guestTeamId,
          periodNumber: 1,
          type: "PeriodEnd",
          timestamp: "2026-09-03T10:20:00.000Z",
        },
        {
          id: "home-start",
          matchId,
          teamId,
          periodNumber: 1,
          type: "PeriodStart",
          timestamp: "2026-09-03T10:00:00.000Z",
        },
      ];
      mockHydrationResponses(responses);
      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnValue({
            delete: vi.fn().mockResolvedValue(1),
          }),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      await hydrateMatchData(matchId, guestTeamId);

      const toLocal = (id: string, type: number, timestamp: string) => ({
        id,
        matchId,
        teamId: guestTeamId,
        periodNumber: 1,
        type,
        timestamp,
        sequenceNumber: 0,
        isSynced: 1,
      });
      expect(db.timeanchors.bulkPut).toHaveBeenCalledWith([
        toLocal("g-start", 0, "2026-09-03T10:00:00.000Z"),
        toLocal("g-stop", 2, "2026-09-03T10:05:00.000Z"),
        toLocal("g-resume", 3, "2026-09-03T10:06:00.000Z"),
        toLocal("g-end", 1, "2026-09-03T10:20:00.000Z"),
      ]);
    });
  });

  it("should preserve the optional Match Studio fields and leave them out when the server omits them", async () => {
    const buildEvent = (id: string) => ({
      id,
      matchLineupId: "l-1",
      eventDefinitionId: "def-1",
      periodNumber: 1,
      eventTimestamp: "2026-11-20T10:01:00.000Z",
      isLeadToGoal: false,
    });
    const buildAnchor = (id: string): TimeAnchorResponse => ({
      id,
      matchId,
      teamId,
      periodNumber: 1,
      type: "PeriodStart",
      timestamp: "2026-11-20T10:00:00.000Z",
    });
    const buildPresence = (id: string) => ({
      id,
      matchLineupId: "l-1",
      periodNumber: 1,
      timeIn: "2026-11-20T10:00:00.000Z",
      timeOut: null,
    });
    const reviewVideoUrl = "https://videos.example/match.mp4";
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ id: matchId, tournamentId: "t-1", reviewVideoUrl })
      .mockResolvedValueOnce([{ id: "l-1", matchId }])
      .mockResolvedValueOnce([
        { ...buildAnchor("a-video"), videoTimeSec: 12.5 },
        { ...buildAnchor("a-no-video"), videoTimeSec: null },
        buildAnchor("a-legacy"),
      ])
      .mockResolvedValueOnce([
        {
          ...buildPresence("p-video"),
          timeInVideoSec: 3.25,
          timeOutVideoSec: 90,
        },
        buildPresence("p-legacy"),
      ])
      .mockResolvedValueOnce([
        {
          ...buildEvent("e-video"),
          videoTimeSec: 42.75,
          isNormalizedTimeLocked: true,
        },
        buildEvent("e-legacy"),
      ])
      .mockResolvedValueOnce([
        {
          id: "def-1",
          name: "Timeout",
          isTeamEvent: true,
          possessionChange: "Gained",
          isOwnGoal: false,
        },
        { id: "def-legacy", name: "Legacy" },
      ])
      .mockResolvedValueOnce({
        id: "t-1",
        sportId: "sport-1",
        configurationId: "cfg-1",
      });
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
      { id: "cfg-1", sportId: "sport-1" } as unknown as Awaited<
        ReturnType<typeof sportService.getSportConfigurations>
      >[0],
    ]);

    await hydrateMatchData(matchId, teamId);

    expect(db.matches.put).toHaveBeenCalledWith(
      expect.objectContaining({ id: matchId, reviewVideoUrl }),
    );

    const [anchors] = vi.mocked(db.timeanchors.bulkPut).mock
      .calls[0] as unknown as [TimeAnchor[]];
    expect(anchors.map((anchor) => anchor.videoTimeSec)).toEqual([
      12.5,
      null,
      undefined,
    ]);
    expect(anchors[2]).not.toHaveProperty("videoTimeSec");

    const [presences] = vi.mocked(db.playerpresences.bulkPut).mock
      .calls[0] as unknown as [PlayerPresence[]];
    expect(presences[0]).toMatchObject({
      timeInVideoSec: 3.25,
      timeOutVideoSec: 90,
    });
    expect(presences[1]).not.toHaveProperty("timeInVideoSec");

    const [events] = vi.mocked(db.gameevents.bulkPut).mock
      .calls[0] as unknown as [GameEvent[]];
    expect(events[0]).toMatchObject({
      videoTimeSec: 42.75,
      isNormalizedTimeLocked: true,
      isSynced: 1,
    });
    expect(events[1]).not.toHaveProperty("videoTimeSec");
    expect(events[1]).not.toHaveProperty("isNormalizedTimeLocked");

    const [definitions] = vi.mocked(db.eventdefinitions.bulkPut).mock
      .calls[0] as unknown as [EventDefinitionLookup[]];
    expect(definitions[0]).toMatchObject({
      isTeamEvent: true,
      possessionChange: "Gained",
      isOwnGoal: false,
    });
    expect(definitions[1]).not.toHaveProperty("isTeamEvent");
    expect(definitions[1]).not.toHaveProperty("possessionChange");
    expect(definitions[1]).not.toHaveProperty("isOwnGoal");
  });

  describe("mapTimeAnchorResponseToLocal", () => {
    const baseResponse: TimeAnchorResponse = {
      id: "anchor-1",
      matchId: "m-1",
      teamId: "team-a",
      periodNumber: 2,
      type: "PeriodEnd",
      timestamp: "2026-09-03T10:00:00.000Z",
    };

    it.each([
      ["PeriodStart", 0],
      ["PeriodEnd", 1],
      ["StoppageStart", 2],
      ["StoppageEnd", 3],
    ] as const)("should map %s to local type %i", (type, expected) => {
      expect(
        mapTimeAnchorResponseToLocal(
          { ...baseResponse, type },
          "m-1",
          "team-a",
        ),
      ).toEqual({
        id: "anchor-1",
        matchId: "m-1",
        teamId: "team-a",
        periodNumber: 2,
        type: expected,
        timestamp: "2026-09-03T10:00:00.000Z",
        sequenceNumber: 0,
        isSynced: 1,
      });
    });

    it("should accept legacy numeric anchor types", () => {
      const legacy = {
        ...baseResponse,
        type: 2,
      } as unknown as TimeAnchorResponse;

      expect(mapTimeAnchorResponseToLocal(legacy, "m-1", "team-a")).toEqual(
        expect.objectContaining({ type: 2, sequenceNumber: 0, isSynced: 1 }),
      );
    });

    it("should inherit the hydration matchId and teamId when the response omits them", () => {
      const legacy: TimeAnchorResponse = {
        ...baseResponse,
        matchId: undefined,
        teamId: undefined,
      };

      expect(mapTimeAnchorResponseToLocal(legacy, "m-1", "team-a")).toEqual(
        expect.objectContaining({ matchId: "m-1", teamId: "team-a" }),
      );
    });

    it.each<[string, TimeAnchorResponse]>([
      ["another team", { ...baseResponse, teamId: "team-b" }],
      ["a missing id", { ...baseResponse, id: undefined }],
      ["an empty id", { ...baseResponse, id: "" }],
      ["a missing type", { ...baseResponse, type: undefined }],
      [
        "an unknown numeric type",
        { ...baseResponse, type: 7 } as unknown as TimeAnchorResponse,
      ],
      ["a missing periodNumber", { ...baseResponse, periodNumber: undefined }],
      ["a missing timestamp", { ...baseResponse, timestamp: undefined }],
    ])("should skip an anchor with %s", (_label, response) => {
      expect(
        mapTimeAnchorResponseToLocal(response, "m-1", "team-a"),
      ).toBeNull();
    });
  });
  describe("isActiveLocalDraft", () => {
    it("should return false for a missing match record", () => {
      expect(isActiveLocalDraft(undefined)).toBe(false);
      expect(isActiveLocalDraft(null)).toBe(false);
    });

    it("should honour an explicit isLocalDraft flag over recorded scores", () => {
      expect(
        isActiveLocalDraft({ isLocalDraft: true, homeScore: 3, guestScore: 2 }),
      ).toBe(true);
      expect(
        isActiveLocalDraft({
          isLocalDraft: false,
          homeScore: null,
          guestScore: null,
        }),
      ).toBe(false);
    });

    it("should fall back to unrecorded scores for legacy records without the flag", () => {
      expect(isActiveLocalDraft({ homeScore: null, guestScore: null })).toBe(
        true,
      );
      expect(isActiveLocalDraft({ homeScore: 4, guestScore: null })).toBe(true);
      expect(isActiveLocalDraft({ homeScore: 4, guestScore: 1 })).toBe(false);
    });
  });

  describe("2nd-team local draft recovery (isLocalDraft)", () => {
    const scoredMatch: MatchLookup = {
      id: matchId,
      tournamentId: "t-1",
      homeTeamId: "team-home",
      guestTeamId: teamId,
      scheduledAt: "2026-09-01T10:00:00Z",
      matchNumber: "3",
      venue: "Pool 1",
      temperature: 24,
      homeScore: 7,
      guestScore: 5,
      createdAt: "2026-09-01T09:00:00Z",
      userId: "user-1",
    };

    it("should flag the hydrated match as an active local draft even when its result is already recorded", async () => {
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({ ...scoredMatch, tournamentId: undefined })
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await hydrateMatchData(matchId, teamId, "user-1");

      expect(db.matches.put).toHaveBeenCalledWith(
        expect.objectContaining({
          id: matchId,
          homeScore: 7,
          guestScore: 5,
          userId: "user-1",
          trackedTeamId: teamId,
          isLocalDraft: true,
        }),
      );
    });

    it("should detect an interrupted 2nd-team draft of an already-scored match", async () => {
      const draft: MatchLookup = {
        ...scoredMatch,
        trackedTeamId: teamId,
        isLocalDraft: true,
      };
      vi.mocked(db.matches.toArray).mockResolvedValueOnce([draft]);

      const unfinished = await checkUnfinishedMatch("user-1");

      expect(unfinished).toEqual({ ...draft, trackedTeamId: teamId });
    });

    it("should ignore cached finalized matches explicitly flagged as non-drafts", async () => {
      vi.mocked(db.matches.toArray).mockResolvedValueOnce([
        { ...scoredMatch, isLocalDraft: false },
        {
          ...scoredMatch,
          id: "m-cached-2",
          homeScore: null,
          isLocalDraft: false,
        },
      ]);

      const unfinished = await checkUnfinishedMatch("user-1");

      expect(unfinished).toBeNull();
    });

    it("should purge an already-scored 2nd-team draft and uncatch only the discarded team", async () => {
      vi.mocked(apiClient.delete).mockResolvedValueOnce({});
      vi.mocked(db.matches.get).mockResolvedValue({
        ...scoredMatch,
        trackedTeamId: teamId,
        isLocalDraft: true,
      } as never);

      await discardUnfinishedMatch(matchId, undefined, undefined, "user-1");

      expect(db.matches.delete).toHaveBeenCalledWith(matchId);
      expect(db.syncQueue.put).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: "DELETE",
          endpoint: `/Matches/${matchId}/teams/${teamId}/catch`,
        }),
      );
      expect(apiClient.delete).toHaveBeenCalledTimes(1);
      expect(apiClient.delete).toHaveBeenCalledWith(
        `/Matches/${matchId}/teams/${teamId}/catch`,
      );
    });

    it("should not discard a cached finalized match flagged as a non-draft", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...scoredMatch,
        isLocalDraft: false,
      } as never);

      await discardUnfinishedMatch(matchId, teamId, undefined, "user-1");

      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(db.syncQueue.put).not.toHaveBeenCalled();
      expect(apiClient.delete).not.toHaveBeenCalled();
    });
  });
});
