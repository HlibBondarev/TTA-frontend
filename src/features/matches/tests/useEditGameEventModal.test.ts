import { renderHook, act, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import {
  useEditGameEventModal,
  checkIsPositive,
  parseEventTimestampMs,
  isPresenceActiveAtTimestamp,
  partitionLineupsByEventPresence,
} from "../hooks/useEditGameEventModal";
import { db } from "../../../db/ttaDatabase";

let mockAuth0User: { sub?: string; email?: string } | undefined = {
  sub: "user-123",
  email: "test@example.com",
};

let liveQueryCallback: ((config: unknown) => void) | null = null;

vi.mock("dexie", async (importOriginal) => {
  const actual = await importOriginal<typeof import("dexie")>();
  return {
    ...actual,
    liveQuery: vi.fn((fn: () => Promise<unknown>) => ({
      subscribe: (observer: { next: (val: unknown) => void }) => {
        liveQueryCallback = observer.next;
        void fn().then((val) => observer.next(val));
        return {
          unsubscribe: vi.fn(),
        };
      },
    })),
  };
});

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    get user() {
      return mockAuth0User;
    },
  }),
}));

let mockReduxState: Record<string, unknown> = {
  auth: { currentUserId: "user-123" },
  match: {
    activeMatchId: "match-1",
    activeTeamId: "team-1",
    periodNumber: 1,
    isPeriodActive: true,
    isInsideStoppage: false,
    isPeriodEnded: false,
    globalSequenceNumber: 1,
    recentActions: [],
    hydrationVersion: 0,
  },
};

vi.mock("react-redux", () => ({
  useSelector: (fn: (state: unknown) => unknown) => fn(mockReduxState),
  useDispatch: () => vi.fn(),
}));

const mockUpdateGameEvent = vi.fn();

vi.mock("../hooks/useGameEvents", () => ({
  useGameEvents: () => ({
    updateGameEvent: mockUpdateGameEvent,
  }),
}));

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    matches: {
      get: vi.fn().mockResolvedValue({
        id: "match-1",
        tournamentId: "tour-1",
      }),
    },
    tournaments: {
      get: vi.fn().mockResolvedValue({
        id: "tour-1",
        sportId: "sport-1",
        configurationId: "config-1",
      }),
    },
    sportconfigurations: {
      get: vi.fn().mockResolvedValue({
        id: "config-1",
        playground: "<svg>Court</svg>",
        shotMap: "<svg>Goal</svg>",
      }),
    },
    gameevents: {
      get: vi.fn().mockResolvedValue({
        id: "action-123",
        locationX: 35.5,
        locationY: 70.0,
        shotLocationX: 12.0,
        shotLocationY: 80.0,
      }),
    },
    usereventpresets: {
      where: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { eventDefinitionId: "def-1", isEnabled: true, sortOrder: 1 },
          { eventDefinitionId: "def-2", isEnabled: true, sortOrder: 2 },
          { eventDefinitionId: "def-3", isEnabled: true, sortOrder: 3 },
        ]),
      }),
    },
    eventdefinitions: {
      bulkGet: vi.fn().mockResolvedValue([
        { id: "def-1", name: "Pass", isPositive: true, isShot: false },
        { id: "def-2", name: "Goal", isPositive: true, isShot: true, score: 1 },
        { id: "def-3", name: "Foul", isPositive: false, isShot: false },
      ]),
      get: vi.fn().mockImplementation((id: string) => {
        const defs: Record<
          string,
          {
            id: string;
            name: string;
            isPositive: boolean;
            isShot?: boolean;
            score?: number;
          }
        > = {
          "def-1": {
            id: "def-1",
            name: "Pass",
            isPositive: true,
            isShot: false,
          },
          "def-2": {
            id: "def-2",
            name: "Goal",
            isPositive: true,
            isShot: true,
            score: 1,
          },
          "def-3": {
            id: "def-3",
            name: "Foul",
            isPositive: false,
            isShot: false,
          },
        };
        return Promise.resolve(defs[id]);
      }),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: "def-1", name: "Pass", isPositive: true, isShot: false },
            {
              id: "def-2",
              name: "Goal",
              isPositive: true,
              isShot: true,
              score: 1,
            },
            { id: "def-3", name: "Foul", isPositive: false, isShot: false },
          ]),
        }),
      }),
    },
    matchlineups: {
      get: vi.fn().mockImplementation((id: string) => {
        const lineups: Record<
          string,
          { id: string; number: number; matchId: string }
        > = {
          "lineup-1": { id: "lineup-1", number: 7, matchId: "match-1" },
          "lineup-2": { id: "lineup-2", number: 10, matchId: "match-1" },
        };
        return Promise.resolve(lineups[id]);
      }),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: "lineup-1", number: 7, matchId: "match-1" },
            { id: "lineup-2", number: 10, matchId: "match-1" },
          ]),
        }),
      }),
    },
    playerpresences: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    },
  },
}));

describe("useEditGameEventModal Custom Hook", () => {
  const sampleAction = {
    id: "action-123",
    playerNumber: 7,
    actionName: "Pass",
    isPositive: true,
    timestamp: new Date().toISOString(),
    matchLineupId: "lineup-1",
    eventDefinitionId: "def-1",
    isLeadToGoal: true,
    isSynced: 0,
    periodNumber: 1,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    liveQueryCallback = null;
    mockAuth0User = { sub: "user-123", email: "test@example.com" };
    mockReduxState = {
      auth: { currentUserId: "user-123" },
      match: {
        activeMatchId: "match-1",
        activeTeamId: "team-1",
        periodNumber: 1,
        isPeriodActive: true,
        isInsideStoppage: false,
        isPeriodEnded: false,
        globalSequenceNumber: 1,
        recentActions: [],
        hydrationVersion: 0,
      },
    };
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "config-1",
      playground: "<svg>Court</svg>",
      shotMap: "<svg>Goal</svg>",
    } as never);
  });

  it("should evaluate checkIsPositive helper correctly for camelCase and lowerCase properties", () => {
    expect(
      checkIsPositive({
        id: "1",
        sportId: "s1",
        name: "Pass",
        shortName: "PS",
        isPositive: true,
        isShot: false,
      }),
    ).toBe(true);

    expect(
      checkIsPositive({
        id: "2",
        ispositive: true,
      } as unknown as Parameters<typeof checkIsPositive>[0]),
    ).toBe(true);

    expect(
      checkIsPositive({
        id: "3",
        sportId: "s1",
        name: "Foul",
        shortName: "FL",
        isPositive: false,
        isShot: false,
      }),
    ).toBe(false);
  });

  it("should initialize state and load lineup, definitions, and event coordinates from Dexie", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.selectedMatchLineupId).toBe("lineup-1");
    expect(result.current.selectedEventDefinitionId).toBe("def-2");
    expect(result.current.activeTab).toBe("positive");
    expect(result.current.locationX).toBe(35.5);
    expect(result.current.locationY).toBe(70.0);
    expect(result.current.shotLocationX).toBe(12.0);
    expect(result.current.shotLocationY).toBe(80.0);
    expect(result.current.hasLocation).toBe(true);
    expect(result.current.hasShotLocation).toBe(true);
    expect(result.current.lineups).toHaveLength(2);
    expect(result.current.playground).toBe("<svg>Court</svg>");
    expect(result.current.shotMap).toBe("<svg>Goal</svg>");
  });

  it("should observe sport configuration changes via liveQuery and update shotMap dynamically", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isDefinitionsLoaded).toBe(true);
      expect(result.current.shotMap).toBe("<svg>Goal</svg>");
      expect(result.current.playground).toBe("<svg>Court</svg>");
    });

    act(() => {
      if (liveQueryCallback) {
        liveQueryCallback({
          id: "config-1",
          playground: "<svg>Updated Court</svg>",
          shotMap: "<svg>Updated Goal Target</svg>",
        });
      }
    });

    expect(result.current.playground).toBe("<svg>Updated Court</svg>");
    expect(result.current.shotMap).toBe("<svg>Updated Goal Target</svg>");

    act(() => {
      if (liveQueryCallback) {
        liveQueryCallback({
          id: "config-1",
        });
      }
    });

    expect(result.current.playground).toBeNull();
    expect(result.current.shotMap).toBeNull();
  });

  it("should resolve currentUserId from Redux auth.user.id fallback when auth0 is missing", async () => {
    mockAuth0User = undefined;
    mockReduxState = {
      auth: { user: { id: "redux-user-456" } },
      match: {
        activeMatchId: "match-1",
        activeTeamId: "team-1",
        periodNumber: 1,
      },
    };

    mockUpdateGameEvent.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(db.usereventpresets.where).toHaveBeenCalledWith({
      userId: "redux-user-456",
      sportId: "sport-1",
    });

    expect(mockUpdateGameEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "action-123",
      }),
    );
  });

  it("should handle tab switching between positive, negative, map, and shots", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-2" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.handleTabClick("negative");
    });
    expect(result.current.activeTab).toBe("negative");

    act(() => {
      result.current.handleTabClick("map");
    });
    expect(result.current.activeTab).toBe("map");

    act(() => {
      result.current.handleTabClick("shots");
    });
    expect(result.current.activeTab).toBe("shots");

    act(() => {
      result.current.handleTabClick("positive");
    });
    expect(result.current.activeTab).toBe("positive");
    expect(result.current.selectedEventDefinitionId).toBe("def-2");
  });

  it("should separate positive and negative actions correctly in displayedActions", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.displayedActions.every((d) => d.isPositive)).toBe(
      true,
    );

    act(() => {
      result.current.handleTabClick("negative");
    });

    expect(result.current.displayedActions.every((d) => !d.isPositive)).toBe(
      true,
    );
  });

  it("should update selected action definition and automatically clear shot coordinates when switching to non-shot action", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-2" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.isShotSelected).toBe(true);

    act(() => {
      result.current.handleActionSelect({
        id: "def-1",
        name: "Pass",
        isPositive: true,
        isShot: false,
        sportId: "sport-1",
        shortName: "P",
      });
    });

    expect(result.current.selectedEventDefinitionId).toBe("def-1");
    expect(result.current.isShotSelected).toBe(false);
    expect(result.current.shotLocationX).toBeNull();
    expect(result.current.shotLocationY).toBeNull();
  });

  it("should force isLeadToGoal to false when selecting Goal action during save", async () => {
    mockUpdateGameEvent.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.handleActionSelect({
        id: "def-2",
        name: "Goal",
        isPositive: true,
        isShot: true,
        score: 1,
        sportId: "sport-1",
        shortName: "G",
      });
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).toHaveBeenCalledWith(
      expect.objectContaining({ isLeadToGoal: false }),
    );
  });

  it("should update location coordinates via handleLocationSelect", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.handleLocationSelect(45.0, 55.0);
    });

    expect(result.current.locationX).toBe(45.0);
    expect(result.current.locationY).toBe(55.0);
    expect(result.current.hasLocation).toBe(true);

    act(() => {
      result.current.handleLocationSelect(null, null);
    });

    expect(result.current.locationX).toBeNull();
    expect(result.current.locationY).toBeNull();
    expect(result.current.hasLocation).toBe(false);
  });

  it("should update shot location coordinates via handleShotLocationSelect", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-2" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.handleShotLocationSelect(25.0, 90.0);
    });

    expect(result.current.shotLocationX).toBe(25.0);
    expect(result.current.shotLocationY).toBe(90.0);
    expect(result.current.hasShotLocation).toBe(true);
  });

  it("should allow changing selected match lineup ID", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.setSelectedMatchLineupId("lineup-2");
    });

    expect(result.current.selectedMatchLineupId).toBe("lineup-2");
  });

  it("should execute handleSave successfully and call updateGameEvent with expected payload", async () => {
    mockUpdateGameEvent.mockResolvedValue(undefined);

    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.setSelectedMatchLineupId("lineup-2");
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).toHaveBeenCalledWith({
      eventId: "action-123",
      selectedPlayerId: "lineup-2",
      actionName: "Pass",
      eventDefinitionId: "def-1",
      isPositive: true,
      isLeadToGoal: true,
      locationX: 35.5,
      locationY: 70.0,
      shotLocationX: null,
      shotLocationY: null,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(result.current.isSaving).toBe(false);
  });

  it("should set error state when updateGameEvent rejects during handleSave", async () => {
    mockUpdateGameEvent.mockRejectedValueOnce(
      new Error("Failed to write to database"),
    );

    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(result.current.error).toBe("Failed to write to database");
    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.isSaving).toBe(false);
  });

  it("should prevent handleSave when selectedMatchLineupId is empty or location is not loaded", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    act(() => {
      result.current.setSelectedMatchLineupId("");
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).not.toHaveBeenCalled();
  });

  it("should set error state when loading event location coordinates fails", async () => {
    vi.mocked(db.gameevents.get).mockRejectedValueOnce(
      new Error("Dexie gameevent read error"),
    );

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.error).toBe("Failed to load event coordinates.");
    });

    expect(result.current.isLocationLoaded).toBe(false);
  });

  it("should handle error when loading lineup fails", async () => {
    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockRejectedValueOnce(new Error("Match lineup error")),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.error).toBe("Failed to load match roster.");
    });
  });

  it("should handle error when loading match details fails and block handleSave", async () => {
    vi.mocked(db.matches.get).mockRejectedValueOnce(
      new Error("Match read error"),
    );

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.error).toBe(
        "Failed to load match or sport definitions.",
      );
    });

    expect(result.current.isDefinitionsLoaded).toBe(false);

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).not.toHaveBeenCalled();
  });

  it("should block handleSave until event definitions are loaded and resolved", async () => {
    let resolveMatchDetails!: (value: unknown) => void;
    const matchDetailsPromise = new Promise((resolve) => {
      resolveMatchDetails = resolve;
    });

    vi.mocked(db.matches.get).mockReturnValueOnce(matchDetailsPromise as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-2" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
    });

    expect(result.current.isDefinitionsLoaded).toBe(false);

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).not.toHaveBeenCalled();

    resolveMatchDetails({ id: "match-1", tournamentId: "tour-1" });

    await waitFor(() => {
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "action-123",
        shotLocationX: 12.0,
        shotLocationY: 80.0,
      }),
    );
  });

  it("should handle non-Error generic exception during handleSave", async () => {
    mockUpdateGameEvent.mockRejectedValueOnce("String error");

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(result.current.error).toBe("Failed to update action.");
  });

  it("should fallback to default definitions ordered by sortOrder when user has no presets", async () => {
    vi.mocked(db.usereventpresets.where).mockReturnValueOnce({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.usereventpresets.where>);

    vi.mocked(db.eventdefinitions.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          {
            id: "def-b",
            name: "Block",
            isPositive: true,
            sortOrder: 10,
            sportId: "sport-1",
          },
          {
            id: "def-a",
            name: "Assist",
            isPositive: true,
            sortOrder: 2,
            sportId: "sport-1",
          },
          {
            id: "def-custom",
            name: "Custom",
            isPositive: true,
            sortOrder: 1,
            ownerId: "user-99",
            sportId: "sport-1",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.eventdefinitions.where>);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-a" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.displayedActions.map((d) => d.id)).toEqual([
      "def-a",
      "def-b",
    ]);
  });

  it("should filter out disabled presets and preserve defined sortOrder", async () => {
    vi.mocked(db.usereventpresets.where).mockReturnValueOnce({
      toArray: vi.fn().mockResolvedValue([
        { eventDefinitionId: "def-enabled-2", isEnabled: true, sortOrder: 2 },
        { eventDefinitionId: "def-disabled", isEnabled: false, sortOrder: 1 },
        { eventDefinitionId: "def-enabled-1", isEnabled: true, sortOrder: 1 },
      ]),
    } as unknown as ReturnType<typeof db.usereventpresets.where>);

    vi.mocked(db.eventdefinitions.bulkGet).mockResolvedValueOnce([
      { id: "def-enabled-1", name: "Steal", isPositive: true, isShot: false },
      {
        id: "def-enabled-2",
        name: "Goal",
        isPositive: true,
        isShot: true,
        score: 1,
      },
    ] as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-enabled-1" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(db.eventdefinitions.bulkGet).toHaveBeenCalledWith([
      "def-enabled-1",
      "def-enabled-2",
    ]);
  });

  it("should retain recorded current event definition when it is absent from user presets", async () => {
    vi.mocked(db.usereventpresets.where).mockReturnValueOnce({
      toArray: vi
        .fn()
        .mockResolvedValue([
          { eventDefinitionId: "def-preset-1", isEnabled: true, sortOrder: 1 },
        ]),
    } as unknown as ReturnType<typeof db.usereventpresets.where>);

    vi.mocked(db.eventdefinitions.bulkGet).mockResolvedValueOnce([
      { id: "def-preset-1", name: "Pass", isPositive: true, isShot: false },
    ] as never);

    vi.mocked(db.eventdefinitions.get).mockResolvedValueOnce({
      id: "def-legacy-recorded",
      name: "Legacy Special Action",
      isPositive: true,
      isShot: false,
    } as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-legacy-recorded" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(
      result.current.displayedActions.some(
        (d) => d.id === "def-legacy-recorded",
      ),
    ).toBe(true);
  });

  it("should set error state when definitions are loaded but selectedEventDef is missing during handleSave", async () => {
    vi.mocked(db.eventdefinitions.get).mockResolvedValueOnce(
      undefined as never,
    );

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: { ...sampleAction, eventDefinitionId: "def-missing-999" },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(result.current.error).toBe(
      "Selected action definition was not found.",
    );
    expect(mockUpdateGameEvent).not.toHaveBeenCalled();
  });

  it("should preserve field edits and keep cleared shot coordinates null when switching from shot action to Pass while Dexie read is pending", async () => {
    let resolveGameEvent!: (value: unknown) => void;
    const gameEventPromise = new Promise((resolve) => {
      resolveGameEvent = resolve;
    });

    vi.mocked(db.gameevents.get).mockReturnValueOnce(gameEventPromise as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    expect(result.current.isLocationLoaded).toBe(false);

    // User edits field and shot coordinates on a shot action while DB read is pending
    act(() => {
      result.current.handleLocationSelect(88.0, 99.0);
      result.current.handleShotLocationSelect(44.0, 55.0);
    });

    expect(result.current.locationX).toBe(88.0);
    expect(result.current.locationY).toBe(99.0);
    expect(result.current.shotLocationX).toBe(44.0);
    expect(result.current.shotLocationY).toBe(55.0);

    // User switches action to Pass (non-shot) while DB read is still pending
    act(() => {
      result.current.handleActionSelect({
        id: "def-1",
        name: "Pass",
        isPositive: true,
        isShot: false,
        sportId: "sport-1",
        shortName: "P",
      });
    });

    expect(result.current.shotLocationX).toBeNull();
    expect(result.current.shotLocationY).toBeNull();

    // DB read resolves with initial DB values
    resolveGameEvent({
      id: "action-123",
      locationX: 10.0,
      locationY: 20.0,
      shotLocationX: 30.0,
      shotLocationY: 40.0,
    });

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
    });

    // User's field edit is preserved and cleared shot coordinates remain null
    expect(result.current.locationX).toBe(88.0);
    expect(result.current.locationY).toBe(99.0);
    expect(result.current.shotLocationX).toBeNull();
    expect(result.current.shotLocationY).toBeNull();
  });

  it("should hide SHOTS tab when shot action has neither valid shotMap nor saved target while preserving shot classification on save", async () => {
    mockUpdateGameEvent.mockResolvedValue(undefined);
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "config-1",
      playground: '<svg viewBox="0 0 600 1000">Court</svg>',
      shotMap: null,
    } as never);
    vi.mocked(db.gameevents.get).mockResolvedValueOnce({
      id: "action-123",
      locationX: 35.5,
      locationY: 70.0,
      shotLocationX: null,
      shotLocationY: null,
    } as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.isShotSelected).toBe(false);

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateGameEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventDefinitionId: "def-2",
        shotLocationX: null,
        shotLocationY: null,
      }),
    );
  });

  it("should keep SHOTS tab available for a shot with saved target when shotMap is absent and fall back when target is cleared", async () => {
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "config-1",
      playground: '<svg viewBox="0 0 600 1000">Court</svg>',
      shotMap: null,
    } as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.isShotSelected).toBe(true);

    act(() => {
      result.current.handleTabClick("shots");
    });
    expect(result.current.activeTab).toBe("shots");

    // Clearing the saved target with no shotMap hides SHOTS tab and falls back to positive/negative
    act(() => {
      result.current.handleShotLocationSelect(null, null);
    });

    expect(result.current.isShotSelected).toBe(false);
    expect(result.current.activeTab).toBe("positive");
  });

  it("should enable SHOTS tab when a valid shotMap SVG is present even without a saved target", async () => {
    vi.mocked(db.sportconfigurations.get).mockResolvedValue({
      id: "config-1",
      playground: '<svg viewBox="0 0 600 1000">Court</svg>',
      shotMap:
        '<svg viewBox="0 0 100 50"><rect width="100" height="50" /></svg>',
    } as never);
    vi.mocked(db.gameevents.get).mockResolvedValueOnce({
      id: "action-123",
      locationX: 35.5,
      locationY: 70.0,
      shotLocationX: null,
      shotLocationY: null,
    } as never);

    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.isShotSelected).toBe(true);
  });

  it("should ignore shot location updates while a save is pending", async () => {
    let resolveSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    mockUpdateGameEvent.mockReturnValueOnce(pendingSave);

    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    expect(result.current.shotLocationX).toBe(12.0);
    expect(result.current.shotLocationY).toBe(80.0);

    // Start save without resolving yet
    act(() => {
      void result.current.handleSave();
    });
    expect(result.current.isSaving).toBe(true);

    // Attempt to update shot target while save is in-flight
    act(() => {
      result.current.handleShotLocationSelect(95.0, 15.0);
    });

    expect(result.current.shotLocationX).toBe(12.0);
    expect(result.current.shotLocationY).toBe(80.0);

    // Finish save
    await act(async () => {
      resolveSave();
      await pendingSave;
    });

    expect(result.current.isSaving).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("should not load or retain stored shot coordinates from a non-shot event when later selecting a shot definition", async () => {
    const { result } = renderHook(() =>
      useEditGameEventModal({
        action: sampleAction,
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    // Stored shot coordinates on a non-shot event must not be loaded
    expect(result.current.shotLocationX).toBeNull();
    expect(result.current.shotLocationY).toBeNull();
    expect(result.current.hasShotLocation).toBe(false);

    // Selecting a shot definition later must start with a clean shot target
    act(() => {
      result.current.handleActionSelect({
        id: "def-2",
        name: "Goal",
        isPositive: true,
        isShot: true,
        score: 1,
        sportId: "sport-1",
        shortName: "G",
      });
    });

    expect(result.current.selectedEventDefinitionId).toBe("def-2");
    expect(result.current.shotLocationX).toBeNull();
    expect(result.current.shotLocationY).toBeNull();
    expect(result.current.hasShotLocation).toBe(false);
  });

  it("should preserve unsaved coordinate edits when currentUserId updates after initial load", async () => {
    mockAuth0User = undefined;
    mockReduxState = {
      auth: {},
      match: {
        activeMatchId: "match-1",
        activeTeamId: "team-1",
        periodNumber: 1,
      },
    };

    const { result, rerender } = renderHook(() =>
      useEditGameEventModal({
        action: {
          ...sampleAction,
          actionName: "Goal",
          eventDefinitionId: "def-2",
        },
        matchId: "match-1",
        onClose: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(result.current.isLocationLoaded).toBe(true);
      expect(result.current.isDefinitionsLoaded).toBe(true);
    });

    // User edits field and shot coordinates before Auth0 user resolves
    act(() => {
      result.current.handleLocationSelect(88.0, 99.0);
      result.current.handleShotLocationSelect(44.0, 55.0);
    });

    // Auth0 user finishes hydrating, changing currentUserId
    mockAuth0User = { sub: "user-123", email: "test@example.com" };
    rerender();

    await waitFor(() => {
      expect(db.usereventpresets.where).toHaveBeenCalledWith({
        userId: "user-123",
        sportId: "sport-1",
      });
    });

    // Unsaved coordinate edits must not be overwritten by stored Dexie values
    expect(result.current.locationX).toBe(88.0);
    expect(result.current.locationY).toBe(99.0);
    expect(result.current.shotLocationX).toBe(44.0);
    expect(result.current.shotLocationY).toBe(55.0);
  });

  describe("Event-Time Presence Grouping & Pure Helpers", () => {
    it("should parse standard and .NET 7-digit fractional tick ISO timestamps and reject invalid strings", () => {
      const msStandard = parseEventTimestampMs("2026-11-20T10:05:00.123Z");
      const msDotNetTicks = parseEventTimestampMs(
        "2026-11-20T10:05:00.1234567Z",
      );
      expect(Number.isNaN(msStandard)).toBe(false);
      expect(msDotNetTicks).toBe(msStandard);

      expect(Number.isNaN(parseEventTimestampMs(""))).toBe(true);
      expect(Number.isNaN(parseEventTimestampMs("   "))).toBe(true);
      expect(Number.isNaN(parseEventTimestampMs(null))).toBe(true);
      expect(Number.isNaN(parseEventTimestampMs(undefined))).toBe(true);
      expect(Number.isNaN(parseEventTimestampMs("not-a-timestamp"))).toBe(true);
    });

    it("should evaluate isPresenceActiveAtTimestamp using inclusive timeIn and timeOut bounds", () => {
      const eventTimeMs = parseEventTimestampMs("2026-11-20T10:05:00.000Z");

      // Open interval covering event time
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "2026-11-20T10:00:00.000Z", timeOut: null },
          eventTimeMs,
        ),
      ).toBe(true);

      // Exact lower boundary (timeIn === eventTimestamp)
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "2026-11-20T10:05:00.000Z", timeOut: null },
          eventTimeMs,
        ),
      ).toBe(true);

      // Exact upper boundary (auto-exited at eventTimestamp: timeOut === eventTimestamp)
      expect(
        isPresenceActiveAtTimestamp(
          {
            timeIn: "2026-11-20T10:00:00.000Z",
            timeOut: "2026-11-20T10:05:00.0000000Z",
          },
          eventTimeMs,
        ),
      ).toBe(true);

      // Entered after event time
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "2026-11-20T10:05:01.000Z", timeOut: null },
          eventTimeMs,
        ),
      ).toBe(false);

      // Exited before event time
      expect(
        isPresenceActiveAtTimestamp(
          {
            timeIn: "2026-11-20T10:00:00.000Z",
            timeOut: "2026-11-20T10:04:59.000Z",
          },
          eventTimeMs,
        ),
      ).toBe(false);

      // Invalid eventTimeMs or unparseable timeIn/timeOut
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "2026-11-20T10:00:00.000Z", timeOut: null },
          Number.NaN,
        ),
      ).toBe(false);
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "invalid", timeOut: null },
          eventTimeMs,
        ),
      ).toBe(false);
      expect(
        isPresenceActiveAtTimestamp(
          { timeIn: "2026-11-20T10:00:00.000Z", timeOut: "invalid" },
          eventTimeMs,
        ),
      ).toBe(false);
    });

    it("should partition lineups into active and bench sets or return ungrouped when no active match exists", () => {
      const sortedLineups = [
        {
          id: "l-4",
          matchId: "m-1",
          playerRosterId: "r-4",
          number: 4,
          positionId: null,
        },
        {
          id: "l-7",
          matchId: "m-1",
          playerRosterId: "r-7",
          number: 7,
          positionId: null,
        },
        {
          id: "l-10",
          matchId: "m-1",
          playerRosterId: "r-10",
          number: 10,
          positionId: null,
        },
      ];

      const grouped = partitionLineupsByEventPresence(
        sortedLineups,
        new Set(["l-4", "l-10"]),
      );
      expect(grouped.hasEventPresenceGrouping).toBe(true);
      expect(grouped.activeAtEventLineups.map((l) => l.number)).toEqual([
        4, 10,
      ]);
      expect(grouped.benchAtEventLineups.map((l) => l.number)).toEqual([7]);

      const ungrouped = partitionLineupsByEventPresence(
        sortedLineups,
        new Set(["foreign-lineup-id"]),
      );
      expect(ungrouped.hasEventPresenceGrouping).toBe(false);
      expect(ungrouped.activeAtEventLineups).toEqual([]);
      expect(ungrouped.benchAtEventLineups).toEqual([]);
    });

    it("should group lineups into activeAtEventLineups and benchAtEventLineups sorted by number, including auto-exited player at eventTimestamp", async () => {
      vi.mocked(db.gameevents.get).mockResolvedValueOnce({
        id: "action-123",
        periodNumber: 2,
        eventTimestamp: "2026-11-20T10:15:00.000Z",
        locationX: 35.5,
        locationY: 70.0,
      } as never);

      vi.mocked(db.matchlineups.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: "lineup-12", number: 12, matchId: "match-1" },
            { id: "lineup-3", number: 3, matchId: "match-1" },
            { id: "lineup-10", number: 10, matchId: "match-1" },
            { id: "lineup-7", number: 7, matchId: "match-1" },
          ]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.playerpresences.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            // Open presence in period 2
            {
              id: "p-1",
              matchLineupId: "lineup-10",
              periodNumber: 2,
              timeIn: "2026-11-20T10:10:00.000Z",
              timeOut: null,
              sequenceNumber: 1,
              isSynced: 1,
            },
            // Auto-exited at exact eventTimestamp (inclusive bound)
            {
              id: "p-2",
              matchLineupId: "lineup-3",
              periodNumber: 2,
              timeIn: "2026-11-20T10:10:00.000Z",
              timeOut: "2026-11-20T10:15:00.000Z",
              sequenceNumber: 2,
              isSynced: 0,
            },
            // Substituted out before eventTimestamp -> Bench at Event Time
            {
              id: "p-3",
              matchLineupId: "lineup-7",
              periodNumber: 2,
              timeIn: "2026-11-20T10:10:00.000Z",
              timeOut: "2026-11-20T10:12:00.000Z",
              sequenceNumber: 3,
              isSynced: 1,
            },
            // Entered after eventTimestamp -> Bench at Event Time
            {
              id: "p-4",
              matchLineupId: "lineup-12",
              periodNumber: 2,
              timeIn: "2026-11-20T10:15:01.000Z",
              timeOut: null,
              sequenceNumber: 4,
              isSynced: 1,
            },
          ]),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const { result } = renderHook(() =>
        useEditGameEventModal({
          action: sampleAction,
          matchId: "match-1",
          onClose: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(result.current.hasEventPresenceGrouping).toBe(true);
      });

      expect(db.playerpresences.where).toHaveBeenCalledWith("periodNumber");
      expect(result.current.activeAtEventLineups.map((l) => l.number)).toEqual([
        3, 10,
      ]);
      expect(result.current.benchAtEventLineups.map((l) => l.number)).toEqual([
        7, 12,
      ]);
    });

    it("should resolve presence grouping deterministically when matchlineups finishes after gameevents and playerpresences", async () => {
      vi.mocked(db.gameevents.get).mockResolvedValueOnce({
        id: "action-123",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:05:00.000Z",
      } as never);

      vi.mocked(db.playerpresences.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            {
              id: "p-1",
              matchLineupId: "lineup-2",
              periodNumber: 1,
              timeIn: "2026-11-20T10:00:00.000Z",
              timeOut: null,
              sequenceNumber: 1,
              isSynced: 1,
            },
          ]),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      let resolveLineups!: (value: unknown) => void;
      const delayedLineups = new Promise((resolve) => {
        resolveLineups = resolve;
      });

      vi.mocked(db.matchlineups.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockReturnValueOnce(delayedLineups),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      const { result } = renderHook(() =>
        useEditGameEventModal({
          action: sampleAction,
          matchId: "match-1",
          onClose: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(result.current.isLocationLoaded).toBe(true);
      });
      expect(result.current.hasEventPresenceGrouping).toBe(false);

      act(() => {
        resolveLineups([
          { id: "lineup-2", number: 10, matchId: "match-1" },
          { id: "lineup-1", number: 7, matchId: "match-1" },
        ]);
      });

      await waitFor(() => {
        expect(result.current.hasEventPresenceGrouping).toBe(true);
      });

      expect(result.current.activeAtEventLineups.map((l) => l.id)).toEqual([
        "lineup-2",
      ]);
      expect(result.current.benchAtEventLineups.map((l) => l.id)).toEqual([
        "lineup-1",
      ]);
    });

    it("should skip querying playerpresences and fall back cleanly when periodNumber is missing or timestamp is invalid", async () => {
      // Default mock for db.gameevents.get has no periodNumber
      const { result, unmount } = renderHook(() =>
        useEditGameEventModal({
          action: sampleAction,
          matchId: "match-1",
          onClose: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(result.current.isLocationLoaded).toBe(true);
        expect(result.current.lineups).toHaveLength(2);
      });

      expect(db.playerpresences.where).not.toHaveBeenCalled();
      expect(result.current.hasEventPresenceGrouping).toBe(false);
      expect(result.current.error).toBeNull();
      unmount();

      // Valid periodNumber but invalid timestamp on both event and action
      vi.mocked(db.gameevents.get).mockResolvedValueOnce({
        id: "action-123",
        periodNumber: 1,
        eventTimestamp: "invalid-date",
      } as never);

      const { result: resultInvalidTs, unmount: unmountInvalidTs } = renderHook(
        () =>
          useEditGameEventModal({
            action: { ...sampleAction, timestamp: "also-invalid" },
            matchId: "match-1",
            onClose: vi.fn(),
          }),
      );

      await waitFor(() => {
        expect(resultInvalidTs.current.isLocationLoaded).toBe(true);
      });

      expect(db.playerpresences.where).not.toHaveBeenCalled();
      expect(resultInvalidTs.current.hasEventPresenceGrouping).toBe(false);
      expect(resultInvalidTs.current.error).toBeNull();
      unmountInvalidTs();

      // Empty persisted eventTimestamp must not fall back to action.timestamp
      vi.mocked(db.gameevents.get).mockResolvedValueOnce({
        id: "action-123",
        periodNumber: 1,
        eventTimestamp: "",
      } as never);

      const { result: resultEmptyTs } = renderHook(() =>
        useEditGameEventModal({
          action: { ...sampleAction, timestamp: "2026-11-20T10:05:00.000Z" },
          matchId: "match-1",
          onClose: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(resultEmptyTs.current.isLocationLoaded).toBe(true);
      });

      expect(db.playerpresences.where).not.toHaveBeenCalled();
      expect(resultEmptyTs.current.hasEventPresenceGrouping).toBe(false);
      expect(resultEmptyTs.current.error).toBeNull();
    });

    it("should fall back cleanly without setting error when playerpresences query rejects", async () => {
      vi.mocked(db.gameevents.get).mockResolvedValueOnce({
        id: "action-123",
        periodNumber: 1,
        eventTimestamp: "2026-11-20T10:05:00.000Z",
      } as never);

      vi.mocked(db.playerpresences.where).mockReturnValueOnce({
        equals: vi.fn().mockReturnValue({
          toArray: vi
            .fn()
            .mockRejectedValueOnce(new Error("Presence table read failure")),
        }),
      } as unknown as ReturnType<typeof db.playerpresences.where>);

      const { result } = renderHook(() =>
        useEditGameEventModal({
          action: sampleAction,
          matchId: "match-1",
          onClose: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(result.current.isLocationLoaded).toBe(true);
        expect(result.current.lineups).toHaveLength(2);
      });

      expect(result.current.hasEventPresenceGrouping).toBe(false);
      expect(result.current.error).toBeNull();
    });
  });
});
