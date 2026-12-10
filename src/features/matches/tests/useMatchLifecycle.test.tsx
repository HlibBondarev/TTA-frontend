import { renderHook, act, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import {
  useMatchLifecycle,
  calculatePeriodState,
  type EndPeriodResult,
} from "../hooks/useMatchLifecycle";
import matchReducer, {
  type MatchState,
  setActiveMatch,
  setPeriodStatePayload,
  resetMatchState,
} from "../store/matchSlice";
import { db, type TimeAnchor } from "../../../db/ttaDatabase";
import { apiClient } from "../../../api/client";
import { matchLockService } from "../../../services/matchLockService";
import { vi, describe, beforeEach, test, expect } from "vitest";

vi.mock("../../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

let mockTimeAnchors: TimeAnchor[] = [];
let mockSyncQueue: Array<{
  id?: number;
  payload: string;
  [key: string]: unknown;
}> = [];
let mockPlayerPresences: Array<{
  id: string;
  periodNumber: number;
  timeOut: string | null;
  matchLineupId: string;
  [key: string]: unknown;
}> = [];

let mockMatches: Record<string, unknown> = {};
let mockTournaments: Record<string, unknown> = {};
let mockSportConfigs: Record<string, unknown> = {};

const seedAnchorsFromState = (matchState: Partial<MatchState> = {}) => {
  const matchId = matchState.activeMatchId || "test-match-id";
  const teamId = matchState.activeTeamId || "test-team-id";
  const periodNumber = matchState.periodNumber ?? 1;

  if (matchState.isPeriodActive || matchState.isPeriodEnded) {
    mockTimeAnchors.push({
      id: "seed-start-anchor",
      matchId,
      teamId,
      periodNumber,
      type: 0,
      timestamp: "2020-01-01T10:00:00Z",
      sequenceNumber: 1,
      isSynced: 0,
    });
  }

  if (matchState.isInsideStoppage) {
    mockTimeAnchors.push({
      id: "seed-stoppage-start-anchor",
      matchId,
      teamId,
      periodNumber,
      type: 2,
      timestamp: "2020-01-01T10:05:00Z",
      sequenceNumber: 2,
      isSynced: 0,
    });
  }

  if (matchState.isPeriodEnded) {
    mockTimeAnchors.push({
      id: "seed-end-anchor",
      matchId,
      teamId,
      periodNumber,
      type: 1,
      timestamp: "2020-01-01T10:10:00Z",
      sequenceNumber: 3,
      isSynced: 0,
    });
    mockSyncQueue.push({
      id: 101,
      actionType: "POST",
      endpoint: `/Matches/${matchId}/anchors`,
      payload: JSON.stringify([{ id: "seed-end-anchor" }]),
      createdAt: "2020-01-01T10:10:00Z",
    });
  }
};

type AnchorIndexKey = string | readonly [string, string];

/**
 * Emulates Dexie `equals` for both the `matchId` and `[matchId+teamId]` indexes.
 */
const matchesAnchorIndexKey = (
  anchor: TimeAnchor,
  key: AnchorIndexKey,
): boolean => {
  if (typeof key === "string") {
    return anchor.matchId === key.trim();
  }
  const [matchId, teamId] = key;
  return anchor.matchId === matchId.trim() && anchor.teamId === teamId.trim();
};

const createWhereEqualsMock = () =>
  vi.fn().mockImplementation((key: AnchorIndexKey) => {
    const matchAnchors = mockTimeAnchors.filter((a) =>
      matchesAnchorIndexKey(a, key),
    );
    return {
      toArray: vi
        .fn()
        .mockImplementation(() => Promise.resolve([...matchAnchors])),
      filter: vi
        .fn()
        .mockImplementation((predicate: (a: TimeAnchor) => boolean) => ({
          toArray: vi
            .fn()
            .mockImplementation(() =>
              Promise.resolve([...matchAnchors.filter(predicate)]),
            ),
        })),
    };
  });

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    matches: {
      get: vi.fn((id: string) => Promise.resolve(mockMatches[id])),
      put: vi.fn(),
    },
    tournaments: {
      get: vi.fn((id: string) => Promise.resolve(mockTournaments[id])),
      put: vi.fn(),
    },
    sportconfigurations: {
      get: vi.fn((id: string) => Promise.resolve(mockSportConfigs[id])),
      put: vi.fn(),
    },
    timeanchors: {
      get: vi.fn((id: string) =>
        Promise.resolve(mockTimeAnchors.find((a) => a.id === id)),
      ),
      add: vi.fn((anchor: TimeAnchor) => {
        mockTimeAnchors.push(anchor);
        return Promise.resolve(anchor.id);
      }),
      delete: vi.fn((id: string) => {
        mockTimeAnchors = mockTimeAnchors.filter((a) => a.id !== id);
        return Promise.resolve();
      }),
      where: vi.fn().mockImplementation(() => ({
        equals: createWhereEqualsMock(),
      })),
      orderBy: vi.fn().mockImplementation((field: string) => ({
        last: vi.fn().mockImplementation(() => {
          if (field === "sequenceNumber" && mockTimeAnchors.length > 0) {
            const sorted = [...mockTimeAnchors].sort(
              (a, b) => a.sequenceNumber - b.sequenceNumber,
            );
            return Promise.resolve(sorted[sorted.length - 1]);
          }
          return Promise.resolve(undefined);
        }),
      })),
    },
    matchlineups: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    },
    gameevents: {
      orderBy: vi.fn().mockReturnValue({
        last: vi.fn().mockResolvedValue(undefined),
      }),
    },
    playerpresences: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
      update: vi.fn((id: string, updateData: Record<string, unknown>) => {
        const index = mockPlayerPresences.findIndex((p) => p.id === id);
        if (index !== -1) {
          mockPlayerPresences[index] = {
            ...mockPlayerPresences[index],
            ...updateData,
          };
        }
        return Promise.resolve(1);
      }),
      orderBy: vi.fn().mockReturnValue({
        last: vi.fn().mockResolvedValue(undefined),
      }),
    },
    syncQueue: {
      add: vi.fn(
        (item: { id?: number; payload?: string; [key: string]: unknown }) => {
          const id = item.id ?? mockSyncQueue.length + 1;
          const newItem = {
            payload: "",
            ...item,
            id,
          };
          mockSyncQueue.push(newItem);
          return Promise.resolve(id);
        },
      ),
      delete: vi.fn((id: number) => {
        mockSyncQueue = mockSyncQueue.filter((i) => i.id !== id);
        return Promise.resolve();
      }),
      filter: vi.fn(
        (predicate?: (item: Record<string, unknown>) => boolean) => ({
          toArray: vi.fn().mockImplementation(() => {
            return Promise.resolve(
              predicate
                ? mockSyncQueue.filter((item) => predicate(item))
                : mockSyncQueue,
            );
          }),
        }),
      ),
    },
    transaction: vi.fn((...args: unknown[]) => {
      const cb = args[args.length - 1];
      return typeof cb === "function" ? cb() : undefined;
    }),
  },
}));

const createTestStore = (preloadedMatchState: Partial<MatchState> = {}) => {
  mockTimeAnchors = [];
  mockSyncQueue = [];
  seedAnchorsFromState(preloadedMatchState);

  return configureStore({
    reducer: {
      match: matchReducer,
    },
    preloadedState: {
      match: {
        activeMatchId: "test-match-id",
        activeTeamId: "test-team-id",
        periodNumber: 1,
        homeScore: 0,
        guestScore: 0,
        isPeriodActive: false,
        isInsideStoppage: false,
        stoppageStartedAt: null,
        isPeriodEnded: false,
        globalSequenceNumber: 0,
        recentActions: [],
        hydrationVersion: 0,
        ...preloadedMatchState,
      },
    },
  });
};

describe("useMatchLifecycle Hook & State Machine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTimeAnchors = [];
    mockSyncQueue = [];
    mockPlayerPresences = [];
    matchLockService.clearAllMatchLocks();

    mockMatches = {
      "test-match-id": { id: "test-match-id", tournamentId: "test-tourn-id" },
      "match-padded-id": {
        id: "match-padded-id",
        tournamentId: "test-tourn-id",
      },
    };
    mockTournaments = {
      "test-tourn-id": {
        id: "test-tourn-id",
        configurationId: "test-config-id",
      },
    };
    mockSportConfigs = {
      "test-config-id": { id: "test-config-id", periodsCount: 4 },
    };

    vi.mocked(
      db.timeanchors.get as unknown as (
        id: string,
      ) => Promise<TimeAnchor | undefined>,
    ).mockImplementation((id: string) =>
      Promise.resolve(mockTimeAnchors.find((a) => a.id === id)),
    );

    vi.mocked(db.timeanchors.where).mockImplementation(
      () =>
        ({
          equals: createWhereEqualsMock(),
        }) as unknown as ReturnType<typeof db.timeanchors.where>,
    );

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    vi.mocked(db.playerpresences.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            filter: vi.fn().mockReturnValue({
              toArray: vi.fn().mockResolvedValue([]),
            }),
          }),
        }) as unknown as ReturnType<typeof db.playerpresences.where>,
    );

    vi.mocked(db.playerpresences.update).mockImplementation(((
      key: unknown,
      updateData: Record<string, unknown>,
    ) => {
      if (typeof key === "string") {
        const index = mockPlayerPresences.findIndex((p) => p.id === key);
        if (index !== -1) {
          mockPlayerPresences[index] = {
            ...mockPlayerPresences[index],
            ...updateData,
          };
        }
      }
      return Promise.resolve(1);
    }) as unknown as typeof db.playerpresences.update);

    vi.mocked(db.syncQueue.filter).mockImplementation(((
      predicate?: (item: Record<string, unknown>) => boolean,
    ) => ({
      toArray: vi.fn().mockImplementation(() => {
        return Promise.resolve(
          predicate
            ? mockSyncQueue.filter((item) => predicate(item))
            : mockSyncQueue,
        );
      }),
    })) as unknown as typeof db.syncQueue.filter);

    vi.mocked(db.transaction).mockImplementation(((...args: unknown[]) => {
      const cb = args[args.length - 1];
      if (typeof cb === "function") {
        const timeAnchorsSnapshot = [...mockTimeAnchors];
        const syncQueueSnapshot = [...mockSyncQueue];
        const playerPresencesSnapshot = mockPlayerPresences.map((p) => ({
          ...p,
        }));

        const restoreSnapshots = () => {
          mockTimeAnchors = timeAnchorsSnapshot;
          mockSyncQueue = syncQueueSnapshot;
          mockPlayerPresences = playerPresencesSnapshot;
        };

        try {
          const res = cb();
          if (res && typeof (res as Promise<unknown>).then === "function") {
            return (res as Promise<unknown>).catch((err: unknown) => {
              restoreSnapshots();
              throw err;
            });
          }
          return res;
        } catch (err) {
          restoreSnapshots();
          throw err;
        }
      }
      return Promise.resolve();
    }) as unknown as typeof db.transaction);
  });

  describe("calculatePeriodState Helper", () => {
    test("should calculate inactive initial state when no anchors exist", () => {
      const state = calculatePeriodState([]);
      expect(state).toEqual({
        isPeriodActive: false,
        isInsideStoppage: false,
        isPeriodEnded: false,
        stoppageStartedAt: null,
      });
    });

    test("should calculate active period state after PeriodStart anchor", () => {
      const anchors: TimeAnchor[] = [
        {
          id: "a1",
          matchId: "m1",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 0,
        },
      ];
      const state = calculatePeriodState(anchors);
      expect(state).toEqual({
        isPeriodActive: true,
        isInsideStoppage: false,
        isPeriodEnded: false,
        stoppageStartedAt: null,
      });
    });

    test("should calculate stoppage state when StoppageStart occurs after PeriodStart", () => {
      const anchors: TimeAnchor[] = [
        {
          id: "a1",
          matchId: "m1",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 0,
        },
        {
          id: "a2",
          matchId: "m1",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 2,
          timestamp: "2020-01-01T10:05:00Z",
          sequenceNumber: 2,
          isSynced: 0,
        },
      ];
      const state = calculatePeriodState(anchors);
      expect(state).toEqual({
        isPeriodActive: true,
        isInsideStoppage: true,
        isPeriodEnded: false,
        stoppageStartedAt: "2020-01-01T10:05:00Z",
      });
    });

    test("should calculate ended period state after PeriodEnd anchor", () => {
      const anchors: TimeAnchor[] = [
        {
          id: "a1",
          matchId: "m1",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 0,
        },
        {
          id: "a2",
          matchId: "m1",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 1,
          timestamp: "2020-01-01T10:10:00Z",
          sequenceNumber: 2,
          isSynced: 0,
        },
      ];
      const state = calculatePeriodState(anchors);
      expect(state).toEqual({
        isPeriodActive: false,
        isInsideStoppage: false,
        isPeriodEnded: true,
        stoppageStartedAt: null,
      });
    });

    const buildAnchor = (
      id: string,
      type: number,
      sequenceNumber: number,
      timestamp: string,
    ): TimeAnchor => ({
      id,
      matchId: "m1",
      teamId: "test-team-id",
      periodNumber: 1,
      type,
      timestamp,
      sequenceNumber,
      isSynced: 0,
    });

    test("should track the latest active StoppageStart timestamp across multiple stoppages", () => {
      const state = calculatePeriodState([
        buildAnchor("a1", 0, 1, "2020-01-01T10:00:00Z"),
        buildAnchor("a2", 2, 2, "2020-01-01T10:05:00Z"),
        buildAnchor("a3", 3, 3, "2020-01-01T10:06:00Z"),
        buildAnchor("a4", 2, 4, "2020-01-01T10:08:00Z"),
      ]);
      expect(state.isInsideStoppage).toBe(true);
      expect(state.stoppageStartedAt).toBe("2020-01-01T10:08:00Z");
    });

    test("should reset stoppageStartedAt on StoppageEnd", () => {
      const state = calculatePeriodState([
        buildAnchor("a1", 0, 1, "2020-01-01T10:00:00Z"),
        buildAnchor("a2", 2, 2, "2020-01-01T10:05:00Z"),
        buildAnchor("a3", 3, 3, "2020-01-01T10:06:00Z"),
      ]);
      expect(state.isInsideStoppage).toBe(false);
      expect(state.stoppageStartedAt).toBeNull();
    });

    test("should reset stoppageStartedAt on PeriodEnd and ignore StoppageStart outside an active period", () => {
      const endedState = calculatePeriodState([
        buildAnchor("a1", 0, 1, "2020-01-01T10:00:00Z"),
        buildAnchor("a2", 2, 2, "2020-01-01T10:05:00Z"),
        buildAnchor("a3", 1, 3, "2020-01-01T10:10:00Z"),
      ]);
      expect(endedState.isPeriodEnded).toBe(true);
      expect(endedState.stoppageStartedAt).toBeNull();

      const orphanState = calculatePeriodState([
        buildAnchor("a1", 2, 1, "2020-01-01T10:05:00Z"),
      ]);
      expect(orphanState.isInsideStoppage).toBe(false);
      expect(orphanState.stoppageStartedAt).toBeNull();
    });

    test("should reset stoppageStartedAt on PeriodStart", () => {
      const state = calculatePeriodState([
        buildAnchor("a1", 0, 1, "2020-01-01T10:00:00Z"),
        buildAnchor("a2", 2, 2, "2020-01-01T10:05:00Z"),
        buildAnchor("a3", 0, 3, "2020-01-01T10:06:00Z"),
      ]);
      expect(state.stoppageStartedAt).toBeNull();
    });
  });

  describe("Automatic Period State Hydration", () => {
    test("should automatically resolve and hydrate the maximum period and its active state from timeanchors on mount", async () => {
      const store = createTestStore({
        periodNumber: 1,
        isPeriodActive: false,
        isPeriodEnded: false,
      });

      mockTimeAnchors = [
        {
          id: "p1-start",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 1,
        },
        {
          id: "p1-end",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 1,
          timestamp: "2020-01-01T10:10:00Z",
          sequenceNumber: 2,
          isSynced: 1,
        },
        {
          id: "p2-start",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 2,
          type: 0,
          timestamp: "2020-01-01T10:15:00Z",
          sequenceNumber: 3,
          isSynced: 0,
        },
      ];

      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(2);
        expect(result.current.isPeriodActive).toBe(true);
        expect(result.current.isPeriodEnded).toBe(false);
      });

      expect(store.getState().match.periodNumber).toBe(2);
      expect(store.getState().match.isPeriodActive).toBe(true);
    });

    test("should synchronize period state flags when periodNumber changes during navigation", async () => {
      mockTimeAnchors = [
        {
          id: "p1-start",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 1,
        },
        {
          id: "p1-end",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 1,
          timestamp: "2020-01-01T10:10:00Z",
          sequenceNumber: 2,
          isSynced: 1,
        },
      ];

      const store = createTestStore({
        periodNumber: 1,
        isPeriodActive: false,
        isPeriodEnded: true,
      });

      const { result, rerender } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(1);
        expect(result.current.isPeriodEnded).toBe(true);
      });

      mockTimeAnchors.push({
        id: "p2-start",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 2,
        type: 0,
        timestamp: "2020-01-01T10:15:00Z",
        sequenceNumber: 3,
        isSynced: 0,
      });

      act(() => {
        result.current.nextPeriod();
      });
      rerender();

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(2);
        expect(result.current.isPeriodActive).toBe(true);
        expect(result.current.isPeriodEnded).toBe(false);
      });
    });

    test("should defer marking match as synced until initial max period resolution completes across consecutive sync calls", async () => {
      const store = createTestStore({
        periodNumber: 1,
        isPeriodActive: false,
        isPeriodEnded: false,
      });

      mockTimeAnchors = [
        {
          id: "p1-start",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 1,
        },
        {
          id: "p1-end",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 1,
          timestamp: "2020-01-01T10:10:00Z",
          sequenceNumber: 2,
          isSynced: 1,
        },
        {
          id: "p2-start",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 2,
          type: 0,
          timestamp: "2020-01-01T10:15:00Z",
          sequenceNumber: 3,
          isSynced: 0,
        },
      ];

      const { result, rerender } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      // Trigger immediate re-render to simulate React 18 duplicate effect execution
      rerender();

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(2);
        expect(result.current.isPeriodActive).toBe(true);
      });

      expect(store.getState().match.periodNumber).toBe(2);
    });
  });

  describe("Dynamic SportConfiguration Periods Count Resolution", () => {
    test("should dynamically resolve periodsCount from IndexedDB for active match", async () => {
      const store = createTestStore();
      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(result.current.periodsCount).toBe(4);
      expect(result.current.configError).toBeNull();
      expect(result.current.isFinalPeriod(4)).toBe(true);
      expect(result.current.isFinalPeriod(1)).toBe(false);
    });

    test("fetches tournament from API fallback when missing in IndexedDB and resolves config from Dexie", async () => {
      mockMatches = {
        "test-match-id": {
          id: "test-match-id",
          tournamentId: "missing-tourn-id",
        },
      };
      mockTournaments = {};
      mockSportConfigs = {
        "missing-config-id": { id: "missing-config-id", periodsCount: 4 },
      };

      vi.mocked(apiClient.get).mockResolvedValueOnce({
        id: "missing-tourn-id",
        configurationId: "missing-config-id",
      });

      const store = createTestStore();
      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(apiClient.get).toHaveBeenCalledWith(
        "/Tournaments/missing-tourn-id",
      );
      expect(db.tournaments.put).toHaveBeenCalledWith({
        id: "missing-tourn-id",
        configurationId: "missing-config-id",
      });
      expect(result.current.periodsCount).toBe(4);
    });

    test("should set configError and keep periodsCount null when match or config is missing", async () => {
      mockMatches = {};

      const store = createTestStore({ activeMatchId: "missing-match-id" });
      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(result.current.periodsCount).toBeNull();
      expect(result.current.configError).toContain(
        `Match with ID '${"missing-match-id"}' not found`,
      );

      expect(() => result.current.isFinalPeriod(1)).toThrow(
        /Cannot evaluate isFinalPeriod: periodsCount is not resolved/i,
      );
    });

    test("should set configError when periodsCount is a non-integer float", async () => {
      mockSportConfigs["test-config-id"] = {
        id: "test-config-id",
        periodsCount: 3.5,
      };

      const store = createTestStore();
      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(result.current.periodsCount).toBeNull();
      expect(result.current.configError).toContain(
        "Invalid or missing periodsCount in SportConfiguration",
      );
    });

    test("should throw error and abort endPeriod without Redux state mutation when periodsCount is unresolved", async () => {
      mockMatches = {};

      const store = createTestStore({
        isPeriodActive: true,
        globalSequenceNumber: 1,
      });

      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(result.current.periodsCount).toBeNull();

      await expect(
        act(async () => {
          await result.current.endPeriod();
        }),
      ).rejects.toThrow(/Cannot evaluate isFinalPeriod/i);

      expect(store.getState().match.isPeriodActive).toBe(true);
      expect(store.getState().match.isPeriodEnded).toBe(false);
      expect(store.getState().match.globalSequenceNumber).toBe(1);
    });

    test("should return isFinal=true when ending the final period", async () => {
      mockSportConfigs["test-config-id"] = {
        id: "test-config-id",
        periodsCount: 2,
      };

      const store = createTestStore({
        periodNumber: 2,
        isPeriodActive: true,
      });

      const { result } = renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      expect(result.current.periodsCount).toBe(2);

      let endRes: EndPeriodResult | undefined;
      await act(async () => {
        endRes = await result.current.endPeriod();
      });

      expect(endRes).toEqual({
        anchorId: expect.any(String),
        isFinal: true,
      });
    });
  });

  test("should initialize with values matched from the Redux store", () => {
    const store = createTestStore({ periodNumber: 3, isPeriodActive: true });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    expect(result.current.periodNumber).toBe(3);
    expect(result.current.isPeriodActive).toBe(true);
  });

  test("should evaluate canUndoEndPeriod to true when unsynced PeriodEnd anchor exists", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.canUndoEndPeriod).toBe(true);
    });
  });

  test("should throw error and block logging time anchor if match is locked for finalization", async () => {
    matchLockService.lockMatchForFinalization("test-match-id");

    const store = createTestStore({ isPeriodActive: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.startPeriod();
      }),
    ).rejects.toThrow(
      "Cannot log time anchor: match test-match-id is locked for finalization.",
    );

    expect(db.timeanchors.add).not.toHaveBeenCalled();
  });

  test("should throw error and block revertStartPeriod or revertEndPeriod if match is locked for finalization", async () => {
    const store = createTestStore({ isPeriodActive: true });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    matchLockService.lockMatchForFinalization("test-match-id");

    await expect(
      act(async () => {
        await result.current.revertStartPeriod("seed-start-anchor");
      }),
    ).rejects.toThrow(
      "Cannot revert period start: match test-match-id is locked for finalization.",
    );

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      "Cannot revert period end: match test-match-id is locked for finalization.",
    );
  });

  test("should return canUndoEndPeriod as false when match is locked for finalization", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.canUndoEndPeriod).toBe(true);
    });

    act(() => {
      matchLockService.lockMatchForFinalization("test-match-id");
    });

    await waitFor(() => {
      expect(result.current.canUndoEndPeriod).toBe(false);
    });
  });

  test("should start a period, add a TimeAnchor and push item to syncQueue in IndexedDB", async () => {
    const store = createTestStore({ isPeriodActive: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    let anchorId: string | undefined;
    await act(async () => {
      anchorId = await result.current.startPeriod();
    });

    expect(anchorId).toBeDefined();
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(1);
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        id: anchorId,
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 0,
        sequenceNumber: 1,
      }),
    );
    expect(db.syncQueue.add).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "POST",
        endpoint: "/Matches/test-match-id/anchors",
        payload: expect.stringContaining(anchorId!),
      }),
    );
  });

  test("should start a specific target period when passed to startPeriod", async () => {
    const store = createTestStore({ periodNumber: 1, isPeriodEnded: true });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    let anchorId: string | undefined;
    await act(async () => {
      anchorId = await result.current.startPeriod(2);
    });

    expect(anchorId).toBeDefined();
    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should block starting a period if it is already active or ended", async () => {
    const storeActive = createTestStore({ isPeriodActive: true });
    const { result: resActive } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => (
        <Provider store={storeActive}>{children}</Provider>
      ),
    });

    await act(async () => {
      await resActive.current.startPeriod();
    });
    expect(db.timeanchors.add).not.toHaveBeenCalled();

    const storeEnded = createTestStore({ isPeriodEnded: true });
    const { result: resEnded } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => (
        <Provider store={storeEnded}>{children}</Provider>
      ),
    });

    await act(async () => {
      await resEnded.current.startPeriod();
    });
    expect(db.timeanchors.add).not.toHaveBeenCalled();
  });

  test("should reject startPeriod atomically inside IndexedDB transaction when an existing end anchor is present before initial sync completes", async () => {
    let resolveSyncQuery: (value: TimeAnchor[]) => void = () => {};
    const syncQueryPromise = new Promise<TimeAnchor[]>((resolve) => {
      resolveSyncQuery = resolve;
    });

    let callCount = 0;
    const filterMock = vi
      .fn()
      .mockImplementation((predicate: (a: TimeAnchor) => boolean) => ({
        toArray: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) {
            return syncQueryPromise;
          }
          return Promise.resolve(
            mockTimeAnchors.filter(
              (a) => a.matchId === "test-match-id" && predicate(a),
            ),
          );
        }),
      }));

    vi.mocked(db.timeanchors.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockImplementation((key: AnchorIndexKey) => ({
            toArray: vi.fn().mockImplementation(() => {
              callCount++;
              if (callCount === 1) {
                return syncQueryPromise;
              }
              return Promise.resolve(
                mockTimeAnchors.filter((a) => matchesAnchorIndexKey(a, key)),
              );
            }),
            filter: filterMock,
          })),
        }) as unknown as ReturnType<typeof db.timeanchors.where>,
    );

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: false,
    });

    mockTimeAnchors = [
      {
        id: "existing-start-anchor",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 0,
        timestamp: "2020-01-01T10:00:00Z",
        sequenceNumber: 1,
        isSynced: 1,
      },
      {
        id: "existing-end-anchor",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 1,
        timestamp: "2020-01-01T10:10:00Z",
        sequenceNumber: 2,
        isSynced: 1,
      },
    ];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    const startPromise = result.current.startPeriod();

    resolveSyncQuery(mockTimeAnchors);

    await expect(startPromise).rejects.toThrow(
      "Cannot start period: period is already active or ended.",
    );

    expect(mockTimeAnchors.filter((a) => a.type === 0)).toHaveLength(1);
    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should end a period, set isPeriodEnded=true and push item to syncQueue", async () => {
    const store = createTestStore({ isPeriodActive: true });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let endResult: EndPeriodResult | undefined;
    await act(async () => {
      endResult = await result.current.endPeriod();
    });

    expect(endResult?.anchorId).toBeDefined();
    expect(endResult?.isFinal).toBe(false);
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(1);
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 1,
        sequenceNumber: 2,
      }),
    );
    expect(db.syncQueue.add).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: "POST",
        endpoint: "/Matches/test-match-id/anchors",
      }),
    );
  });

  test("should block ending a period if currently inside a stoppage", async () => {
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: true,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.endPeriod();
    });

    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should remove both time anchor and associated sync queue item atomically in removeTimeAnchor", async () => {
    const mockSyncItemWithId = {
      id: 101,
      actionType: "POST",
      endpoint: "/Matches/test-match-id/anchors",
      payload: JSON.stringify([{ id: "target-anchor-id", type: 0 }]),
      createdAt: new Date().toISOString(),
    };
    const mockSyncItemWithoutId = {
      id: undefined,
      actionType: "POST",
      endpoint: "/Matches/test-match-id/anchors",
      payload: JSON.stringify([{ id: "target-anchor-id", type: 0 }]),
      createdAt: new Date().toISOString(),
    };

    vi.mocked(db.syncQueue.filter).mockReturnValueOnce({
      toArray: vi
        .fn()
        .mockResolvedValue([mockSyncItemWithId, mockSyncItemWithoutId]),
    } as unknown as ReturnType<typeof db.syncQueue.filter>);

    const store = createTestStore();
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.removeTimeAnchor("target-anchor-id");
    });

    expect(db.timeanchors.delete).toHaveBeenCalledWith("target-anchor-id");
    expect(db.syncQueue.filter).toHaveBeenCalled();
    expect(db.syncQueue.delete).toHaveBeenCalledTimes(1);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(101);
  });

  test("should remove time anchor and queue item when revertStartPeriod and revertEndPeriod are called with anchorId", async () => {
    const mockSyncItem = {
      id: 202,
      actionType: "POST",
      endpoint: "/Matches/test-match-id/anchors",
      payload: JSON.stringify([{ id: "revert-anchor-id", type: 0 }]),
      createdAt: new Date().toISOString(),
    };

    vi.mocked(db.syncQueue.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([mockSyncItem]),
    } as unknown as ReturnType<typeof db.syncQueue.filter>);

    const store = createTestStore({ isPeriodActive: true });
    mockTimeAnchors = [
      {
        id: "revert-anchor-id",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 0,
        timestamp: "2020-01-01T10:00:00Z",
        sequenceNumber: 1,
        isSynced: 0,
      },
    ];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertStartPeriod("revert-anchor-id");
    });

    expect(db.timeanchors.delete).toHaveBeenCalledWith("revert-anchor-id");
    expect(db.syncQueue.delete).toHaveBeenCalledWith(202);
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(false);

    mockTimeAnchors.push({
      id: "start-anchor-for-revert",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 1,
      type: 0,
      timestamp: "2020-01-01T10:00:00Z",
      sequenceNumber: 1,
      isSynced: 0,
    });

    await act(async () => {
      await result.current.revertEndPeriod("revert-anchor-id");
    });

    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should revert end period when revertEndPeriod is called without explicit anchorId", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertEndPeriod();
    });

    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should select and delete the latest end anchor by sequenceNumber when multiple exist during revertEndPeriod", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    mockTimeAnchors = [
      {
        id: "older-end-anchor",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 1,
        timestamp: "2020-01-01T10:05:00Z",
        sequenceNumber: 2,
        isSynced: 0,
      },
      {
        id: "newer-end-anchor",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 1,
        timestamp: "2020-01-01T10:10:00Z",
        sequenceNumber: 5,
        isSynced: 0,
      },
    ];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertEndPeriod();
    });

    expect(db.timeanchors.delete).toHaveBeenCalledWith("newer-end-anchor");
    expect(db.timeanchors.delete).not.toHaveBeenCalledWith("older-end-anchor");
  });

  test("should handle revertStartPeriod and revertEndPeriod safely when anchorId is null or undefined", async () => {
    const store = createTestStore({ isPeriodActive: true });
    mockTimeAnchors = [];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertStartPeriod(null);
    });

    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(false);

    mockTimeAnchors.push({
      id: "start-anchor-safe",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 1,
      type: 0,
      timestamp: "2020-01-01T10:00:00Z",
      sequenceNumber: 1,
      isSynced: 0,
    });

    await act(async () => {
      await result.current.revertEndPeriod(undefined);
    });

    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should roll back Redux state and rethrow error when logTimeAnchor fails inside startPeriod, endPeriod, stopTime, or startTime", async () => {
    vi.mocked(db.transaction).mockRejectedValue(
      new Error("IndexedDB transaction failure"),
    );

    const initialSeq = 5;
    const store = createTestStore({
      isPeriodActive: false,
      isInsideStoppage: false,
      globalSequenceNumber: initialSeq,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    await expect(
      act(async () => {
        await result.current.startPeriod();
      }),
    ).rejects.toThrow("IndexedDB transaction failure");
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq);

    act(() => {
      store.dispatch({ type: "match/startPeriodState" });
    });
    mockTimeAnchors = [
      {
        id: "start-fail-test",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 0,
        timestamp: "2020-01-01T10:00:00Z",
        sequenceNumber: 1,
        isSynced: 0,
      },
    ];

    await expect(
      act(async () => {
        await result.current.endPeriod();
      }),
    ).rejects.toThrow("IndexedDB transaction failure");
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq);

    await expect(
      act(async () => {
        await result.current.stopTime();
      }),
    ).rejects.toThrow("IndexedDB transaction failure");
    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq);

    act(() => {
      store.dispatch({ type: "match/startStoppageState" });
    });
    mockTimeAnchors.push({
      id: "stoppage-start-fail-test",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 1,
      type: 2,
      timestamp: "2020-01-01T10:05:00Z",
      sequenceNumber: 2,
      isSynced: 0,
    });

    await expect(
      act(async () => {
        await result.current.startTime();
      }),
    ).rejects.toThrow("IndexedDB transaction failure");
    expect(store.getState().match.isInsideStoppage).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq);
  });

  test("should skip stale Redux rollback and sync in revertStartPeriod if period changes before removeTimeAnchor resolves", async () => {
    let resolveDelete: () => void = () => {};
    const deletePromise = new Promise<void>((resolve) => {
      resolveDelete = resolve;
    });

    vi.mocked(db.transaction).mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1];
      if (typeof cb === "function") {
        return deletePromise.then(() => cb()) as ReturnType<
          typeof db.transaction
        >;
      }
      return Promise.resolve() as ReturnType<typeof db.transaction>;
    });

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: true,
    });

    const { result, rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    let revertPromise!: Promise<void>;
    act(() => {
      revertPromise = result.current.revertStartPeriod("test-anchor-id");
    });

    mockTimeAnchors.push({
      id: "p2-start-anchor",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 2,
      type: 0,
      timestamp: "2020-01-01T10:20:00Z",
      sequenceNumber: 10,
      isSynced: 0,
    });

    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: true,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    expect(store.getState().match.periodNumber).toBe(2);

    await act(async () => {
      resolveDelete();
      await revertPromise;
    });

    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should skip stale Redux rollback on logTimeAnchor failure if context changes before error is handled", async () => {
    let rejectTransaction: (err: Error) => void = () => {};
    const transactionPromise = new Promise<void>((_, reject) => {
      rejectTransaction = reject;
    });

    vi.mocked(db.transaction).mockReturnValue(
      transactionPromise as unknown as ReturnType<typeof db.transaction>,
    );

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
    });

    const { result, rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    let startPromise!: Promise<string | undefined>;
    act(() => {
      startPromise = result.current.startPeriod();
    });

    mockTimeAnchors.push({
      id: "p2-start-anchor-fail-test",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 2,
      type: 0,
      timestamp: "2020-01-01T10:20:00Z",
      sequenceNumber: 10,
      isSynced: 0,
    });

    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: true,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    expect(store.getState().match.periodNumber).toBe(2);

    await act(async () => {
      rejectTransaction(new Error("DB write failure"));
      await expect(startPromise).rejects.toThrow("DB write failure");
    });

    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should ignore syncPeriodStateWithDB when period transitions from 1 to 2 during an async operation", async () => {
    let resolveAddAnchor: () => void = () => {};
    const addAnchorPromise = new Promise<void>((resolve) => {
      resolveAddAnchor = resolve;
    });

    vi.mocked(db.transaction).mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1];
      if (typeof cb === "function") {
        return addAnchorPromise.then(() => cb()) as ReturnType<
          typeof db.transaction
        >;
      }
      return Promise.resolve() as ReturnType<typeof db.transaction>;
    });

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: true,
      isPeriodEnded: false,
    });

    const { result, rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let endPromise!: Promise<EndPeriodResult | undefined>;
    act(() => {
      endPromise = result.current.endPeriod();
    });

    mockTimeAnchors.push({
      id: "p2-start-anchor-ignore-test",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 2,
      type: 0,
      timestamp: "2020-01-01T10:20:00Z",
      sequenceNumber: 10,
      isSynced: 0,
    });

    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: true,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    expect(store.getState().match.periodNumber).toBe(2);

    await act(async () => {
      resolveAddAnchor();
      await endPromise;
    });

    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should stop the timer (stoppage start) and start the timer (stoppage end) properly", async () => {
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.stopTime();
    });

    expect(store.getState().match.isInsideStoppage).toBe(true);
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 2 }),
    );

    await act(async () => {
      await result.current.startTime();
    });

    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 3 }),
    );
  });

  describe("stoppageStartedAt tracking", () => {
    const renderLifecycle = (store: ReturnType<typeof createTestStore>) =>
      renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

    const findAddedAnchor = (type: number): TimeAnchor | undefined =>
      vi
        .mocked(db.timeanchors.add)
        .mock.calls.map(([anchor]) => anchor as TimeAnchor)
        .find((anchor) => anchor.type === type);

    test("should store the StoppageStart anchor timestamp on stopTime and clear it on startTime", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: false,
      });
      const { result } = renderLifecycle(store);

      await act(async () => {
        await result.current.stopTime();
      });

      const stoppageStartAnchor = findAddedAnchor(2);
      expect(stoppageStartAnchor).toBeDefined();
      expect(store.getState().match.stoppageStartedAt).toBe(
        stoppageStartAnchor?.timestamp,
      );
      expect(result.current.stoppageStartedAt).toBe(
        stoppageStartAnchor?.timestamp,
      );

      await act(async () => {
        await result.current.startTime();
      });

      expect(store.getState().match.isInsideStoppage).toBe(false);
      expect(store.getState().match.stoppageStartedAt).toBeNull();
      expect(result.current.stoppageStartedAt).toBeNull();
    });

    test("should keep stoppageStartedAt cleared through endPeriod and the next startPeriod", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: false,
      });
      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      await act(async () => {
        await result.current.stopTime();
      });
      expect(store.getState().match.stoppageStartedAt).not.toBeNull();

      await act(async () => {
        await result.current.startTime();
      });
      await act(async () => {
        await result.current.endPeriod();
      });

      expect(store.getState().match.isPeriodEnded).toBe(true);
      expect(store.getState().match.stoppageStartedAt).toBeNull();

      await act(async () => {
        await result.current.startPeriod(2);
      });

      expect(store.getState().match.isPeriodActive).toBe(true);
      expect(store.getState().match.stoppageStartedAt).toBeNull();
    });

    test("should restore stoppageStartedAt from IndexedDB time anchors on mount", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: true,
      });
      // The seeded store starts without the timestamp, as after a page refresh.
      expect(store.getState().match.stoppageStartedAt).toBeNull();

      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.stoppageStartedAt).toBe("2020-01-01T10:05:00Z");
      });
      expect(store.getState().match.isInsideStoppage).toBe(true);
    });

    test("should restore stoppageStartedAt when syncPeriodStateWithDB is called explicitly", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: false,
      });
      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.isPeriodActive).toBe(true);
      });

      mockTimeAnchors.push({
        id: "external-stoppage-start",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 2,
        timestamp: "2020-01-01T10:07:00Z",
        sequenceNumber: 5,
        isSynced: 0,
      });

      await act(async () => {
        await result.current.syncPeriodStateWithDB();
      });

      expect(store.getState().match.isInsideStoppage).toBe(true);
      expect(store.getState().match.stoppageStartedAt).toBe(
        "2020-01-01T10:07:00Z",
      );
    });

    test("should clear stoppageStartedAt when stopTime fails to persist the anchor", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: false,
      });
      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.isPeriodActive).toBe(true);
      });

      vi.mocked(db.transaction).mockRejectedValue(
        new Error("IndexedDB transaction failure"),
      );

      await expect(
        act(async () => {
          await result.current.stopTime();
        }),
      ).rejects.toThrow("IndexedDB transaction failure");

      expect(store.getState().match.isInsideStoppage).toBe(false);
      expect(store.getState().match.stoppageStartedAt).toBeNull();
    });

    test("should restore the prior stoppageStartedAt when startTime fails to persist the anchor", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: true,
        stoppageStartedAt: "2020-01-01T10:05:00Z",
      });
      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.isInsideStoppage).toBe(true);
      });

      vi.mocked(db.transaction).mockRejectedValue(
        new Error("IndexedDB transaction failure"),
      );

      await expect(
        act(async () => {
          await result.current.startTime();
        }),
      ).rejects.toThrow("IndexedDB transaction failure");

      expect(store.getState().match.isInsideStoppage).toBe(true);
      expect(store.getState().match.stoppageStartedAt).toBe(
        "2020-01-01T10:05:00Z",
      );
    });

    test("should clear stoppageStartedAt on resetMatchState", async () => {
      const store = createTestStore({
        isPeriodActive: true,
        isInsideStoppage: true,
        stoppageStartedAt: "2020-01-01T10:05:00Z",
      });

      act(() => {
        store.dispatch(resetMatchState());
      });

      expect(store.getState().match.isInsideStoppage).toBe(false);
      expect(store.getState().match.stoppageStartedAt).toBeNull();
    });
  });

  test("should block stoppage state triggers if current period is inactive", async () => {
    const store = createTestStore({ isPeriodActive: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.stopTime();
    });

    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should navigate period numbers up and down safely when period is inactive", () => {
    const store = createTestStore({ periodNumber: 1, isPeriodActive: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    act(() => {
      result.current.nextPeriod();
    });
    expect(store.getState().match.periodNumber).toBe(2);

    act(() => {
      result.current.prevPeriod();
    });
    expect(store.getState().match.periodNumber).toBe(1);
  });

  test("should block period navigation when a period is active", () => {
    const store = createTestStore({ periodNumber: 1, isPeriodActive: true });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    act(() => {
      result.current.nextPeriod();
    });
    expect(store.getState().match.periodNumber).toBe(1);
  });

  test("should throw and leave state unchanged if starting period without active match ID", async () => {
    const store = createTestStore({
      activeMatchId: null,
      globalSequenceNumber: 0,
      isPeriodActive: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.startPeriod();
      }),
    ).rejects.toThrow("No active match ID found for logging time anchor.");

    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(0);
  });

  test("should throw and leave state unchanged if ending period without active match ID", async () => {
    const store = createTestStore({
      activeMatchId: null,
      globalSequenceNumber: 0,
      isPeriodActive: true,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.endPeriod();
      }),
    ).rejects.toThrow("No active match ID found for logging time anchor.");

    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(0);
  });

  test("should throw and leave state unchanged if stopping/resuming time without active match ID", async () => {
    const store = createTestStore({
      activeMatchId: null,
      globalSequenceNumber: 0,
      isPeriodActive: true,
      isInsideStoppage: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.stopTime();
      }),
    ).rejects.toThrow("No active match ID found for logging time anchor.");

    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(0);

    await expect(
      act(async () => {
        await result.current.startTime();
      }),
    ).rejects.toThrow("No active match ID found for logging time anchor.");

    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(0);
  });

  test("should block timer start (resume) if not inside stoppage or period is inactive", async () => {
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.startTime();
    });

    expect(store.getState().match.isInsideStoppage).toBe(false);
  });

  test("should safely decrement period number down when period is inactive and greater than 1", () => {
    const store = createTestStore({ periodNumber: 2, isPeriodActive: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    act(() => {
      result.current.prevPeriod();
    });
    expect(store.getState().match.periodNumber).toBe(1);

    act(() => {
      result.current.prevPeriod();
    });
    expect(store.getState().match.periodNumber).toBe(1);
  });

  test("should throw and validate if activeMatchId is whitespace-only when starting a period", async () => {
    const store = createTestStore({
      activeMatchId: "   ",
      globalSequenceNumber: 0,
      isPeriodActive: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.startPeriod();
      }),
    ).rejects.toThrow("No active match ID found for logging time anchor.");
  });

  test("should normalize padded activeMatchId when logging time anchor", async () => {
    const store = createTestStore({
      activeMatchId: "  match-padded-id  ",
      isPeriodActive: false,
    });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    let anchorId: string | undefined;
    await act(async () => {
      anchorId = await result.current.startPeriod();
    });

    expect(anchorId).toBeDefined();
    expect(db.timeanchors.add).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId: "match-padded-id",
      }),
    );
    expect(db.syncQueue.add).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "/Matches/match-padded-id/anchors",
      }),
    );
  });

  test("should ignore stale syncPeriodStateWithDB results when period changes before query completes", async () => {
    let resolveFirstQuery: (value: TimeAnchor[]) => void = () => {};
    const firstQueryPromise = new Promise<TimeAnchor[]>((resolve) => {
      resolveFirstQuery = resolve;
    });

    let callCount = 0;
    vi.mocked(db.timeanchors.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockImplementation(() => {
            callCount++;
            if (callCount === 1) {
              return {
                toArray: vi.fn().mockImplementation(() => firstQueryPromise),
                filter: vi
                  .fn()
                  .mockImplementation(
                    (predicate?: (a: TimeAnchor) => boolean) => ({
                      toArray: vi
                        .fn()
                        .mockImplementation(() =>
                          firstQueryPromise.then((anchors) =>
                            predicate ? anchors.filter(predicate) : anchors,
                          ),
                        ),
                    }),
                  ),
              };
            }
            return {
              toArray: vi.fn().mockResolvedValue([]),
              filter: vi.fn().mockReturnValue({
                toArray: vi.fn().mockResolvedValue([]),
              }),
            };
          }),
        }) as unknown as ReturnType<typeof db.timeanchors.where>,
    );

    const store = createTestStore({ periodNumber: 1, isPeriodActive: false });
    const { rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: false,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    expect(store.getState().match.periodNumber).toBe(2);

    await act(async () => {
      resolveFirstQuery([
        {
          id: "stale-p1-anchor",
          matchId: "test-match-id",
          teamId: "test-team-id",
          periodNumber: 1,
          type: 0,
          timestamp: "2020-01-01T10:00:00Z",
          sequenceNumber: 1,
          isSynced: 0,
        },
      ]);
    });

    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should preserve new period state when delayed endPeriod transaction completes after period switch", async () => {
    let resolveAddAnchor: () => void = () => {};
    const addAnchorPromise = new Promise<void>((resolve) => {
      resolveAddAnchor = resolve;
    });

    vi.mocked(db.transaction).mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1];
      if (typeof cb === "function") {
        return addAnchorPromise.then(() => cb()) as ReturnType<
          typeof db.transaction
        >;
      }
      return Promise.resolve() as ReturnType<typeof db.transaction>;
    });

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: true,
      isPeriodEnded: false,
    });

    const { result, rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let endPromise!: Promise<EndPeriodResult | undefined>;
    act(() => {
      endPromise = result.current.endPeriod();
    });

    mockTimeAnchors.push({
      id: "p2-start-anchor-delayed-test",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 2,
      type: 0,
      timestamp: "2020-01-01T10:20:00Z",
      sequenceNumber: 10,
      isSynced: 0,
    });

    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: true,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    expect(store.getState().match.periodNumber).toBe(2);

    await act(async () => {
      resolveAddAnchor();
      await endPromise;
    });

    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should roll back transaction and preserve ended state when playerpresences update fails inside revertEndPeriod", async () => {
    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "lineup-1" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi.fn().mockResolvedValue(
                [
                  {
                    id: "presence-1",
                    matchLineupId: "lineup-1",
                    timeOut: "2020-01-01T10:10:00Z",
                  },
                ].filter(predicate),
              ),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    vi.mocked(db.playerpresences.update).mockRejectedValueOnce(
      new Error("Player presences update failed"),
    );

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow("Player presences update failed");

    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should only reset player presences for the active match lineups during revertEndPeriod", async () => {
    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockImplementation((matchIdVal: string) => ({
            toArray: vi
              .fn()
              .mockResolvedValue(
                matchIdVal === "test-match-id"
                  ? [{ id: "lineup-match-1" }]
                  : [{ id: "lineup-match-2" }],
              ),
          })),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    const updatedPresences: string[] = [];
    vi.mocked(db.playerpresences.update).mockImplementation(((key: unknown) => {
      if (typeof key === "string") {
        updatedPresences.push(key);
      }
      return Promise.resolve(1);
    }) as unknown as typeof db.playerpresences.update);

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi.fn().mockResolvedValue(
                [
                  {
                    id: "presence-match-1",
                    matchLineupId: "lineup-match-1",
                    timeOut: "2020-01-01T10:10:00Z",
                  },
                  {
                    id: "presence-match-2",
                    matchLineupId: "lineup-match-2",
                    timeOut: "2020-01-01T10:10:00Z",
                  },
                ].filter(predicate),
              ),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    expect(updatedPresences).toEqual(["presence-match-1"]);
    expect(updatedPresences).not.toContain("presence-match-2");
  });

  test("should only reopen player presences matching the max timeOut during revertEndPeriod", async () => {
    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([
                { id: "lineup-earlier-sub" },
                { id: "lineup-period-end" },
              ]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    mockPlayerPresences = [
      {
        id: "presence-earlier-sub",
        periodNumber: 1,
        timeOut: "2020-01-01T10:05:00Z",
        matchLineupId: "lineup-earlier-sub",
      },
      {
        id: "presence-period-end",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-period-end",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    const reopenedPresence = mockPlayerPresences.find(
      (p) => p.id === "presence-period-end",
    );
    expect(reopenedPresence?.timeOut).toBeNull();

    const earlierSubPresence = mockPlayerPresences.find(
      (p) => p.id === "presence-earlier-sub",
    );
    expect(earlierSubPresence?.timeOut).toBe("2020-01-01T10:05:00Z");
  });

  test("should purge orphaned /presence/terminate queue items for the current period during revertEndPeriod", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    const terminateQueueItem = {
      id: 303,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-1"],
        timeOut: "2020-01-01T10:10:00Z",
      }),
      createdAt: "2020-01-01T10:10:00Z",
    };

    const otherPeriodTerminateQueueItem = {
      id: 304,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 2,
        playerLineupIds: ["lineup-1"],
        timeOut: "2020-01-01T10:20:00Z",
      }),
      createdAt: "2020-01-01T10:20:00Z",
    };

    mockSyncQueue.push(terminateQueueItem, otherPeriodTerminateQueueItem);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    expect(db.syncQueue.delete).toHaveBeenCalledWith(303);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(304);
    expect(mockSyncQueue.some((i) => i.id === 303)).toBe(false);
    expect(mockSyncQueue.some((i) => i.id === 304)).toBe(true);
  });

  test("should reject invalid targetPeriodNumber without advancing state", async () => {
    const store = createTestStore({ periodNumber: 1, isPeriodEnded: false });
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.startPeriod(3);
    });

    expect(store.getState().match.periodNumber).toBe(1);
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(db.timeanchors.add).not.toHaveBeenCalled();
  });

  test("should restore prior period number and ended state when logTimeAnchor fails during START PERIOD N+1", async () => {
    vi.mocked(db.transaction).mockRejectedValueOnce(
      new Error("Anchor write failed"),
    );

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
      globalSequenceNumber: 3,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.startPeriod(2);
      }),
    ).rejects.toThrow("Anchor write failed");

    expect(store.getState().match.periodNumber).toBe(1);
    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.globalSequenceNumber).toBe(3);
  });

  test("logs error when tournament API fallback fetch fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mockMatches = {
      "test-match-id": {
        id: "test-match-id",
        tournamentId: "failed-tourn-id",
      },
    };
    mockTournaments = {};

    vi.mocked(apiClient.get).mockRejectedValueOnce(
      new Error("Network connection lost"),
    );

    const store = createTestStore();
    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    expect(consoleSpy).toHaveBeenCalledWith(
      `[useMatchLifecycle] Tournament fallback fetch failed for '${"failed-tourn-id"}':`,
      expect.any(Error),
    );

    consoleSpy.mockRestore();
  });

  test("should auto-close active period and stoppage seamlessly when autoCloseActivePeriod is called", async () => {
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: true,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let endAnchorId: string | undefined;
    await act(async () => {
      endAnchorId = await result.current.autoCloseActivePeriod();
    });

    expect(endAnchorId).toBeDefined();
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(true);
  });

  test("should correctly track and increment globalSequenceNumber during chained autoCloseActivePeriod when inside stoppage", async () => {
    const initialSeq = 5;
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: true,
      globalSequenceNumber: initialSeq,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let endAnchorId: string | undefined;
    await act(async () => {
      endAnchorId = await result.current.autoCloseActivePeriod();
    });

    expect(endAnchorId).toBeDefined();
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq + 2);
  });

  test("should preserve post-stoppage-end globalSequenceNumber if endPeriod fails during autoCloseActivePeriod", async () => {
    let callCount = 0;
    vi.mocked(db.transaction).mockImplementation(((...args: unknown[]) => {
      callCount++;
      if (callCount === 2) {
        return Promise.reject(
          new Error("IndexedDB failure on PeriodEnd anchor"),
        );
      }
      const cb = args[args.length - 1];
      return typeof cb === "function" ? cb() : Promise.resolve();
    }) as unknown as typeof db.transaction);

    const initialSeq = 10;
    const store = createTestStore({
      isPeriodActive: true,
      isInsideStoppage: true,
      globalSequenceNumber: initialSeq,
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    await expect(
      act(async () => {
        await result.current.autoCloseActivePeriod();
      }),
    ).rejects.toThrow("IndexedDB failure on PeriodEnd anchor");

    expect(store.getState().match.isInsideStoppage).toBe(false);
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.globalSequenceNumber).toBe(initialSeq + 1);
  });

  test("should abort revertEndPeriod and throw error if match becomes locked for finalization after deleteEndAnchorAndSyncQueue resolves", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodEnded: true,
    });

    vi.mocked(db.timeanchors.delete).mockImplementationOnce((async (
      id: string,
    ) => {
      matchLockService.lockMatchForFinalization("test-match-id");
      mockTimeAnchors = mockTimeAnchors.filter((a) => a.id !== id);
    }) as unknown as (id: string) => ReturnType<typeof db.timeanchors.delete>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      /Cannot complete period end revert: match test-match-id is locked for finalization/i,
    );

    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should abort autoCloseActivePeriod without calling endPeriod if match context changes during startTime", async () => {
    let resolveStartTime: () => void = () => {};
    const startTimePromise = new Promise<void>((resolve) => {
      resolveStartTime = resolve;
    });

    vi.mocked(db.transaction).mockImplementation(((...args: unknown[]) => {
      const cb = args[args.length - 1];
      if (typeof cb === "function") {
        return startTimePromise.then(() => cb()) as ReturnType<
          typeof db.transaction
        >;
      }
      return Promise.resolve() as ReturnType<typeof db.transaction>;
    }) as unknown as typeof db.transaction);

    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: true,
      isInsideStoppage: true,
    });

    const { result, rerender } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
    });

    let autoClosePromise!: Promise<string | undefined>;
    act(() => {
      autoClosePromise = result.current.autoCloseActivePeriod();
    });

    // Seed Period 2 start anchor so background auto-sync evaluates period 2 as active
    mockTimeAnchors.push({
      id: "p2-start-anchor",
      matchId: "test-match-id",
      teamId: "test-team-id",
      periodNumber: 2,
      type: 0,
      timestamp: "2020-01-01T10:20:00Z",
      sequenceNumber: 10,
      isSynced: 0,
    });

    // Simulate period change in Redux while startTime is still in-flight
    act(() => {
      store.dispatch(
        setPeriodStatePayload({
          periodNumber: 2,
          isPeriodActive: true,
          isInsideStoppage: false,
          isPeriodEnded: false,
        }),
      );
    });
    rerender();

    await act(async () => {
      resolveStartTime();
      const endAnchorId = await autoClosePromise;
      expect(endAnchorId).toBeUndefined();
    });

    // Ensure endPeriod was not called for the new period
    expect(store.getState().match.periodNumber).toBe(2);
    expect(store.getState().match.isPeriodActive).toBe(true);
  });

  test("should preserve earlier mid-period disciplinary /presence/terminate queue items and not reopen disciplinary exits when revertEndPeriod runs (even if period ended with 0 open presences)", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([
                { id: "lineup-dq-mid-period" },
                { id: "lineup-period-end" },
              ]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    const midPeriodDisciplinaryQueueItem = {
      id: 401,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-dq-mid-period"],
        timeOut: "2020-01-01T10:04:00Z",
      }),
      createdAt: "2020-01-01T10:04:00Z",
    };

    mockSyncQueue.push(midPeriodDisciplinaryQueueItem);

    // Case 1: Only the mid-period disciplinary exit exists (period ended with 0 open presences)
    mockPlayerPresences = [
      {
        id: "presence-dq-mid-period",
        periodNumber: 1,
        timeOut: "2020-01-01T10:04:00Z",
        matchLineupId: "lineup-dq-mid-period",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    // End anchor is deleted, active period is restored, and mid-period disciplinary item (401) & presence remain unchanged!
    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(false);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(401);
    expect(mockSyncQueue.some((i) => i.id === 401)).toBe(true);

    // And the mid-period disciplinary exit presence must NOT be reopened!
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:04:00Z");
  });

  test("should resolve an unambiguous legacy period-end termination when anchor timestamp and roster timeOut differ while preserving earlier disciplinary exits", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([
                { id: "lineup-dq-mid-period" },
                { id: "lineup-legacy-end-1" },
                { id: "lineup-legacy-end-2" },
              ]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    // Anchor timestamp is "2020-01-01T10:10:00Z" (seeded by createTestStore).
    // Legacy panel generated roster termination slightly after the anchor ("2020-01-01T10:10:00.250Z").
    mockSyncQueue.push(
      {
        id: 501,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-dq-mid-period"],
          timeOut: "2020-01-01T10:04:00Z",
        }),
        createdAt: "2020-01-01T10:04:00Z",
      },
      {
        id: 502,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-legacy-end-1", "lineup-legacy-end-2"],
          timeOut: "2020-01-01T10:10:00.250Z",
        }),
        createdAt: "2020-01-01T10:10:00.250Z",
      },
    );

    mockPlayerPresences = [
      {
        id: "presence-dq-mid-period",
        periodNumber: 1,
        timeOut: "2020-01-01T10:04:00Z",
        matchLineupId: "lineup-dq-mid-period",
      },
      {
        id: "presence-legacy-end-1",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.250Z",
        matchLineupId: "lineup-legacy-end-1",
      },
      {
        id: "presence-legacy-end-2",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.250Z",
        matchLineupId: "lineup-legacy-end-2",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    // Anchor deleted
    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    // Legacy period-end termination queue item (502) deleted; mid-period DQ item (501) preserved
    expect(db.syncQueue.delete).toHaveBeenCalledWith(502);
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(501);
    expect(mockSyncQueue.some((i) => i.id === 501)).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 502)).toBe(false);

    // Legacy period-end presences reopened; mid-period DQ presence kept closed
    expect(
      mockPlayerPresences.find((p) => p.id === "presence-legacy-end-1")
        ?.timeOut,
    ).toBeNull();
    expect(
      mockPlayerPresences.find((p) => p.id === "presence-legacy-end-2")
        ?.timeOut,
    ).toBeNull();
    expect(
      mockPlayerPresences.find((p) => p.id === "presence-dq-mid-period")
        ?.timeOut,
    ).toBe("2020-01-01T10:04:00Z");

    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(false);
  });

  test("should reject an ambiguous revertEndPeriod without deleting the end anchor when multiple post-anchor termination requests exist", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([{ id: "lineup-1" }, { id: "lineup-2" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    mockSyncQueue.push(
      {
        id: 601,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-1"],
          timeOut: "2020-01-01T10:10:00.250Z",
        }),
        createdAt: "2020-01-01T10:10:00.250Z",
      },
      {
        id: 602,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-2"],
          timeOut: "2020-01-01T10:10:00.500Z",
        }),
        createdAt: "2020-01-01T10:10:00.500Z",
      },
    );

    mockPlayerPresences = [
      {
        id: "presence-1",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.250Z",
        matchLineupId: "lineup-1",
      },
      {
        id: "presence-2",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.500Z",
        matchLineupId: "lineup-2",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      /Cannot undo period end: multiple pending termination requests exist at or after period end/i,
    );

    // Anchor must NOT be deleted when undo is ambiguous
    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(true);
    // Queue items and presences remain intact
    expect(mockSyncQueue.some((i) => i.id === 601)).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 602)).toBe(true);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00.250Z");
    expect(mockPlayerPresences[1].timeOut).toBe("2020-01-01T10:10:00.500Z");
    // Period remains ended
    expect(store.getState().match.isPeriodEnded).toBe(true);
    expect(store.getState().match.isPeriodActive).toBe(false);
  });

  test("should reject revertEndPeriod without deleting the end anchor when a pending termination queue item has no valid timestamp", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    mockSyncQueue.push({
      id: 701,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-1"],
      }),
      createdAt: "2020-01-01T10:10:00Z",
    });

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      /Cannot undo period end: pending termination queue item is missing a valid timestamp/i,
    );

    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 701)).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(true);
  });

  test("should preserve a pre-anchor disciplinary exit sharing the anchor millisecond and reopen only the legacy period-end termination", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([
                { id: "lineup-dq-same-ms" },
                { id: "lineup-legacy-end" },
              ]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    mockSyncQueue.unshift({
      id: 100,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-dq-same-ms"],
        timeOut: "2020-01-01T10:10:00Z",
      }),
      createdAt: "2020-01-01T10:10:00Z",
    });
    mockSyncQueue.push({
      id: 802,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-legacy-end"],
        timeOut: "2020-01-01T10:10:00.250Z",
      }),
      createdAt: "2020-01-01T10:10:00.250Z",
    });

    mockPlayerPresences = [
      {
        id: "presence-dq-same-ms",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-dq-same-ms",
      },
      {
        id: "presence-legacy-end",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.250Z",
        matchLineupId: "lineup-legacy-end",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(100);
    expect(db.syncQueue.delete).toHaveBeenCalledWith(802);
    expect(mockSyncQueue.some((i) => i.id === 100)).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 802)).toBe(false);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
    expect(mockPlayerPresences[1].timeOut).toBeNull();
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(false);
  });

  test("should reject revertEndPeriod without deleting the end anchor when a single post-anchor queue item conflicts with closed presence timestamps", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi
              .fn()
              .mockResolvedValue([{ id: "lineup-1" }, { id: "lineup-2" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    mockSyncQueue.push({
      id: 901,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-1"],
        timeOut: "2020-01-01T10:10:00.250Z",
      }),
      createdAt: "2020-01-01T10:10:00.250Z",
    });

    // Case A: Single post-anchor presence with a different timestamp than the queue item
    mockPlayerPresences = [
      {
        id: "presence-conflict",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.500Z",
        matchLineupId: "lineup-2",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      /Cannot undo period end: closed presences have conflicting post-anchor timestamps/i,
    );

    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 901)).toBe(true);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00.500Z");

    // Case B: Multiple distinct post-anchor closed presence timestamps alongside the single queue item
    mockPlayerPresences = [
      {
        id: "presence-matching",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.250Z",
        matchLineupId: "lineup-1",
      },
      {
        id: "presence-conflicting",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00.500Z",
        matchLineupId: "lineup-2",
      },
    ];

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      /Cannot undo period end: multiple post-anchor closed presence timestamps are ambiguous/i,
    );

    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 901)).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(true);
  });

  test("should preserve a disciplinary exit at the exact anchor timestamp when period ended with no open presences", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "lineup-last-open-dq" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    // Disciplinary exit happened immediately before period end (same millisecond as seed-end-anchor,
    // so queue id 100 < seed-end-anchor queue id 101). Period termination queued NO request because
    // 0 presences remained open.
    mockSyncQueue.unshift({
      id: 100,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-last-open-dq"],
        timeOut: "2020-01-01T10:10:00Z",
      }),
      createdAt: "2020-01-01T10:10:00Z",
    });

    mockPlayerPresences = [
      {
        id: "presence-last-open-dq",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-last-open-dq",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    // End anchor is deleted, but the disciplinary termination queue item and closed presence are preserved
    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    expect(db.syncQueue.delete).not.toHaveBeenCalledWith(100);
    expect(mockSyncQueue.some((i) => i.id === 100)).toBe(true);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(false);
  });

  test("should preserve an already-synced disciplinary exit at the exact anchor timestamp when its queue item was removed by sync and period ended with no open presences", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "lineup-synced-dq" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    // Sync already processed and removed the disciplinary PUT /presence/terminate queue item,
    // marking the closed presence isSynced: 1, while seed-end-anchor (id: 101) remains pending.
    mockPlayerPresences = [
      {
        id: "presence-synced-dq",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-synced-dq",
        isSynced: 1,
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
                isSynced?: number;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await act(async () => {
      await result.current.revertEndPeriod("seed-end-anchor");
    });

    // End anchor is deleted, and the already-synced disciplinary presence MUST remain closed
    expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
    expect(db.playerpresences.update).not.toHaveBeenCalled();
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
    expect(mockPlayerPresences[0].isSynced).toBe(1);
    expect(store.getState().match.isPeriodActive).toBe(true);
    expect(store.getState().match.isPeriodEnded).toBe(false);
  });

  test("should throw and abort revertEndPeriod without mutating DB or Redux state when target PeriodEnd anchor is already synced", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    mockTimeAnchors = [
      {
        id: "seed-end-anchor",
        matchId: "test-match-id",
        teamId: "test-team-id",
        periodNumber: 1,
        type: 1,
        timestamp: "2020-01-01T10:10:00Z",
        sequenceNumber: 2,
        isSynced: 1,
      },
    ];

    mockSyncQueue = [
      {
        id: 201,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-1"],
          timeOut: "2020-01-01T10:10:00Z",
        }),
        createdAt: "2020-01-01T10:10:00Z",
      },
    ];

    mockPlayerPresences = [
      {
        id: "presence-1",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-1",
        isSynced: 0,
      },
    ];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isPeriodEnded).toBe(true);
    });

    await expect(
      act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      }),
    ).rejects.toThrow(
      "Cannot revert period end: period end anchor has already been synchronized.",
    );

    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(db.syncQueue.delete).not.toHaveBeenCalled();
    expect(db.playerpresences.update).not.toHaveBeenCalled();
    expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(true);
    expect(mockSyncQueue.some((i) => i.id === 201)).toBe(true);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
    expect(store.getState().match.isPeriodActive).toBe(false);
    expect(store.getState().match.isPeriodEnded).toBe(true);
  });

  test("should not delete pending /presence/terminate queue items or reopen closed presences when no matching PeriodEnd anchor exists", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    mockTimeAnchors = [];

    mockSyncQueue = [
      {
        id: 301,
        actionType: "PUT",
        endpoint: "/Matches/test-match-id/presence/terminate",
        payload: JSON.stringify({
          periodNumber: 1,
          playerLineupIds: ["lineup-1"],
          timeOut: "2020-01-01T10:10:00Z",
        }),
        createdAt: "2020-01-01T10:10:00Z",
      },
    ];

    mockPlayerPresences = [
      {
        id: "presence-1",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-1",
        isSynced: 0,
      },
    ];

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await act(async () => {
      await result.current.revertEndPeriod("nonexistent-end-anchor");
    });

    expect(db.timeanchors.delete).not.toHaveBeenCalled();
    expect(db.syncQueue.delete).not.toHaveBeenCalled();
    expect(db.playerpresences.update).not.toHaveBeenCalled();
    expect(mockSyncQueue.some((i) => i.id === 301)).toBe(true);
    expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
  });

  test("should not delete a different end anchor or mutate queue/presences when revertEndPeriod is called with a stale anchorId", async () => {
    const store = createTestStore({
      periodNumber: 1,
      isPeriodActive: false,
      isPeriodEnded: true,
    });

    vi.mocked(db.matchlineups.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue([{ id: "lineup-1" }]),
          }),
        }) as unknown as ReturnType<typeof db.matchlineups.where>,
    );

    mockSyncQueue.push({
      id: 950,
      actionType: "PUT",
      endpoint: "/Matches/test-match-id/presence/terminate",
      payload: JSON.stringify({
        periodNumber: 1,
        playerLineupIds: ["lineup-1"],
        timeOut: "2020-01-01T10:10:00Z",
      }),
      createdAt: "2020-01-01T10:10:00Z",
    });

    mockPlayerPresences = [
      {
        id: "presence-1",
        periodNumber: 1,
        timeOut: "2020-01-01T10:10:00Z",
        matchLineupId: "lineup-1",
      },
    ];

    vi.mocked(db.playerpresences.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        filter: vi
          .fn()
          .mockImplementation(
            (
              predicate: (p: {
                matchLineupId: string;
                timeOut: string | null;
              }) => boolean,
            ) => ({
              toArray: vi
                .fn()
                .mockResolvedValue(mockPlayerPresences.filter(predicate)),
            }),
          ),
      }),
    } as unknown as ReturnType<typeof db.playerpresences.where>);

    const { result } = renderHook(() => useMatchLifecycle(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await waitFor(() => {
      expect(result.current.isLoadingConfig).toBe(false);
      expect(result.current.isPeriodEnded).toBe(true);
    });

    act(() => {
      result.current.setIsResultModalOpen(true);
    });
    expect(result.current.isResultModalOpen).toBe(true);

    const dispatchSpy = vi.spyOn(store, "dispatch");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    // Keep findTargetEndAnchor's .filter().toArray() working while failing syncPeriodStateWithDB's .toArray() refresh
    vi.mocked(db.timeanchors.where).mockImplementation(
      () =>
        ({
          equals: vi.fn().mockImplementation((key: AnchorIndexKey) => {
            const matchAnchors = mockTimeAnchors.filter((a) =>
              matchesAnchorIndexKey(a, key),
            );
            return {
              toArray: vi
                .fn()
                .mockRejectedValue(new Error("IndexedDB refresh failed")),
              filter: vi
                .fn()
                .mockImplementation(
                  (predicate: (a: TimeAnchor) => boolean) => ({
                    toArray: vi
                      .fn()
                      .mockResolvedValue([...matchAnchors.filter(predicate)]),
                  }),
                ),
            };
          }),
        }) as unknown as ReturnType<typeof db.timeanchors.where>,
    );

    try {
      await act(async () => {
        await result.current.revertEndPeriod("stale-nonexistent-end-anchor");
      });

      expect(db.timeanchors.delete).not.toHaveBeenCalled();
      expect(db.syncQueue.delete).not.toHaveBeenCalled();
      expect(db.playerpresences.update).not.toHaveBeenCalled();
      expect(dispatchSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "match/startPeriodState" }),
      );
      expect(result.current.isResultModalOpen).toBe(true);
      expect(mockTimeAnchors.some((a) => a.id === "seed-end-anchor")).toBe(
        true,
      );
      expect(mockSyncQueue.some((i) => i.id === 950)).toBe(true);
      expect(mockPlayerPresences[0].timeOut).toBe("2020-01-01T10:10:00Z");
      expect(store.getState().match.isPeriodEnded).toBe(true);
      expect(store.getState().match.isPeriodActive).toBe(false);
    } finally {
      consoleErrorSpy.mockRestore();
      dispatchSpy.mockRestore();
    }
  });
  describe("team-scoped time anchors on a shared matchId", () => {
    const matchId = "test-match-id";
    const homeTeamId = "test-team-id";
    const guestTeamId = "guest-team-id";

    const buildAnchor = (
      id: string,
      teamId: string,
      periodNumber: number,
      type: number,
      sequenceNumber: number,
    ): TimeAnchor => ({
      id,
      matchId,
      teamId,
      periodNumber,
      type,
      timestamp: `2020-01-01T10:${String(sequenceNumber).padStart(2, "0")}:00Z`,
      sequenceNumber,
      isSynced: 0,
    });

    const renderLifecycle = (store: ReturnType<typeof createTestStore>) =>
      renderHook(() => useMatchLifecycle(), {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });

    const seedGuestPeriodTwoInProgress = () => {
      mockTimeAnchors.push(
        buildAnchor("guest-p1-start", guestTeamId, 1, 0, 1),
        buildAnchor("guest-p1-end", guestTeamId, 1, 1, 2),
        buildAnchor("guest-p2-start", guestTeamId, 2, 0, 3),
      );
    };

    test("should derive period state only from the active team's anchors and re-sync when the active team changes", async () => {
      const store = createTestStore();
      seedGuestPeriodTwoInProgress();

      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      });
      expect(result.current.periodNumber).toBe(1);
      expect(result.current.isPeriodActive).toBe(false);
      expect(result.current.isPeriodEnded).toBe(false);

      act(() => {
        store.dispatch(setActiveMatch({ matchId, teamId: guestTeamId }));
      });

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(2);
        expect(result.current.isPeriodActive).toBe(true);
      });
    });

    test("should allow starting a period when only the other team already started it and persist teamId on the anchor and queue payload", async () => {
      const store = createTestStore();
      mockTimeAnchors.push(buildAnchor("guest-p1-start", guestTeamId, 1, 0, 1));

      const { result } = renderLifecycle(store);
      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      let anchorId: string | undefined;
      await act(async () => {
        anchorId = await result.current.startPeriod();
      });

      expect(anchorId).toBeDefined();
      expect(result.current.isPeriodActive).toBe(true);
      expect(db.timeanchors.add).toHaveBeenCalledWith(
        expect.objectContaining({
          id: anchorId,
          matchId,
          teamId: homeTeamId,
          periodNumber: 1,
          type: 0,
        }),
      );
      const queuedAnchor = mockSyncQueue.find((item) =>
        item.payload.includes(anchorId!),
      );
      expect(queuedAnchor?.endpoint).toBe(`/Matches/${matchId}/anchors`);
      expect(JSON.parse(queuedAnchor!.payload)).toEqual([
        expect.objectContaining({ id: anchorId, teamId: homeTeamId, type: 0 }),
      ]);
    });

    test("should still reject a duplicate PeriodStart for the same team", async () => {
      const store = createTestStore();
      const { result } = renderLifecycle(store);
      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });
      mockTimeAnchors.push(buildAnchor("home-p1-start", homeTeamId, 1, 0, 1));

      await expect(
        act(async () => {
          await result.current.startPeriod();
        }),
      ).rejects.toThrow(
        "Cannot start period: period is already active or ended.",
      );
      expect(db.timeanchors.add).not.toHaveBeenCalled();
    });

    test("should reject logging anchors when no active team is selected", async () => {
      const store = createTestStore({ activeTeamId: null });
      const { result } = renderLifecycle(store);
      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      await expect(
        act(async () => {
          await result.current.startPeriod();
        }),
      ).rejects.toThrow("Missing or empty teamId for logging time anchor.");
      expect(db.timeanchors.add).not.toHaveBeenCalled();
      expect(db.syncQueue.add).not.toHaveBeenCalled();
    });

    test("should not expose canUndoEndPeriod for another team's unsynced PeriodEnd anchor", async () => {
      const store = createTestStore({ periodNumber: 1, isPeriodEnded: true });
      mockTimeAnchors = mockTimeAnchors.map((a) => ({
        ...a,
        teamId: guestTeamId,
      }));

      const { result } = renderLifecycle(store);

      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });
      await waitFor(() => {
        expect(result.current.isPeriodEnded).toBe(false);
      });
      expect(result.current.canUndoEndPeriod).toBe(false);

      act(() => {
        store.dispatch(setActiveMatch({ matchId, teamId: guestTeamId }));
      });

      await waitFor(() => {
        expect(result.current.isPeriodEnded).toBe(true);
        expect(result.current.canUndoEndPeriod).toBe(true);
      });
    });

    test("should never revert another team's PeriodEnd anchor even when its id is passed explicitly", async () => {
      const store = createTestStore({ periodNumber: 1, isPeriodEnded: true });
      mockTimeAnchors.push(buildAnchor("guest-p1-end", guestTeamId, 1, 1, 9));

      const { result } = renderLifecycle(store);
      await waitFor(() => {
        expect(result.current.isPeriodEnded).toBe(true);
      });

      await act(async () => {
        await result.current.revertEndPeriod("guest-p1-end");
      });

      expect(db.timeanchors.delete).not.toHaveBeenCalled();
      expect(mockTimeAnchors.map((a) => a.id)).toEqual(
        expect.arrayContaining(["guest-p1-end", "seed-end-anchor"]),
      );
      expect(result.current.isPeriodEnded).toBe(true);

      await act(async () => {
        await result.current.revertEndPeriod("seed-end-anchor");
      });

      expect(db.timeanchors.delete).toHaveBeenCalledWith("seed-end-anchor");
      expect(db.timeanchors.delete).not.toHaveBeenCalledWith("guest-p1-end");
      expect(result.current.isPeriodActive).toBe(true);
    });

    test("should not let a stale startPeriod completion for the previous team overwrite the new active team's restored state", async () => {
      const store = createTestStore();
      seedGuestPeriodTwoInProgress();

      const { result } = renderLifecycle(store);
      await waitFor(() => {
        expect(result.current.isLoadingConfig).toBe(false);
      });

      let releaseHomeAdd: () => void = () => {};
      vi.mocked(db.timeanchors.add).mockImplementationOnce(((
        anchor: TimeAnchor,
      ) =>
        new Promise<string>((resolve) => {
          releaseHomeAdd = () => {
            mockTimeAnchors.push(anchor);
            resolve(anchor.id);
          };
        })) as unknown as typeof db.timeanchors.add);

      let releaseGuestQueries: () => void = () => {};
      const guestQueriesGate = new Promise<void>((resolve) => {
        releaseGuestQueries = resolve;
      });
      vi.mocked(db.timeanchors.where).mockImplementation(
        () =>
          ({
            equals: vi.fn().mockImplementation((key: AnchorIndexKey) => {
              const query = createWhereEqualsMock()(key);
              if (typeof key === "string" || key[1] !== guestTeamId) {
                return query;
              }
              return {
                ...query,
                toArray: () => guestQueriesGate.then(() => query.toArray()),
              };
            }),
          }) as unknown as ReturnType<typeof db.timeanchors.where>,
      );

      let startPromise: Promise<string | undefined> =
        Promise.resolve(undefined);
      act(() => {
        startPromise = result.current.startPeriod();
      });
      await waitFor(() => {
        expect(db.timeanchors.add).toHaveBeenCalledWith(
          expect.objectContaining({ teamId: homeTeamId, type: 0 }),
        );
      });

      await act(async () => {
        store.dispatch(setActiveMatch({ matchId, teamId: guestTeamId }));
      });

      await act(async () => {
        releaseHomeAdd();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      await act(async () => {
        releaseGuestQueries();
        await startPromise;
      });

      await waitFor(() => {
        expect(result.current.periodNumber).toBe(2);
        expect(result.current.isPeriodActive).toBe(true);
      });
      expect(store.getState().match.activeTeamId).toBe(guestTeamId);
      expect(mockTimeAnchors).toContainEqual(
        expect.objectContaining({
          matchId,
          teamId: homeTeamId,
          periodNumber: 1,
          type: 0,
        }),
      );
    });
  });
});
