import { vi, describe, test, expect, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore, combineReducers } from "@reduxjs/toolkit";
import { TTAConsole } from "../components/TTAConsole";
import matchReducer, { addRecentAction } from "../store/matchSlice";
import presenceReducer from "../../playerpresences/store/presenceSlice";
import uiReducer from "../../../store/slices/uiSlice";
import navigationReducer from "../../../store/slices/navigationSlice";
import { db } from "../../../db/ttaDatabase";
import { createGameEventTx } from "../../../db/eventService";

interface MockPresenceProps {
  setSelectedPlayerId: (id: string | null) => void;
  selectedPlayerId: string | null;
}

let mockPeriodActive = true;
let mockPeriodNumber = 1;
let mockInsideStoppage = false;
let mockStoppageStartedAt: string | null = null;
const mockStartTime = vi.hoisted(() => vi.fn<() => Promise<void>>());
let mockPendingLocation: { locationX: number; locationY: number } | null = null;
let mockPendingShotLocation: {
  shotLocationX: number;
  shotLocationY: number;
} | null = null;

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    user: { sub: "user-1", id: "user-1" },
  }),
}));

vi.mock("../components/MatchLifecyclePanel", () => ({
  MatchLifecyclePanel: ({
    onFinalizeSuccess,
  }: {
    onFinalizeSuccess?: () => void;
  }) => <button onClick={onFinalizeSuccess}>Mock Finalize Success</button>,
}));

vi.mock("../hooks/useMatchLifecycle", () => ({
  useMatchLifecycle: () => ({
    periodNumber: mockPeriodNumber,
    isPeriodActive: mockPeriodActive,
    isInsideStoppage: mockInsideStoppage,
    stoppageStartedAt: mockStoppageStartedAt,
    startTime: mockStartTime,
  }),
}));

const mockRecordGameEvent = vi.fn();
const mockHandleLocationSelect = vi.fn();
const mockHandleShotLocationSelect = vi.fn();

vi.mock("../hooks/useTTAConsole", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../hooks/useTTAConsole")>();
  return {
    ...actual,
    useTTAConsole: (options?: unknown) => {
      const result = actual.useTTAConsole(options as never);
      return {
        ...result,
        pendingLocation: mockPendingLocation,
        pendingShotLocation: mockPendingShotLocation,
        handleLocationSelect: mockHandleLocationSelect,
        handleShotLocationSelect: mockHandleShotLocationSelect,
      };
    },
  };
});

vi.mock("../hooks/useGameEvents", () => ({
  useGameEvents: () => ({
    recordGameEvent: mockRecordGameEvent,
  }),
}));

vi.mock("../../playerpresences/components/PlayerPresencePanel", () => ({
  PlayerPresencePanel: ({
    setSelectedPlayerId,
    selectedPlayerId,
  }: MockPresenceProps) => (
    <div>
      <button onClick={() => setSelectedPlayerId("player-1")}>
        Mock Player
      </button>
      <span>Selected: {selectedPlayerId || "none"}</span>
    </div>
  ),
}));

const mockWhereEqualsToArray = vi.hoisted(() => vi.fn());

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    matches: {
      get: vi.fn(),
    },
    tournaments: {
      get: vi.fn(),
    },
    sportconfigurations: {
      get: vi.fn(),
    },
    matchlineups: {
      get: vi.fn(),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    },
    playerrosters: {
      get: vi.fn(),
    },
    usereventpresets: {
      where: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    },
    eventdefinitions: {
      toArray: vi.fn(),
      bulkGet: vi.fn().mockResolvedValue([]),
      where: vi.fn(() => ({
        equals: mockWhereEqualsToArray,
      })),
    },
    gameevents: {
      where: vi.fn().mockReturnValue({
        anyOf: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
    },
  },
}));

vi.mock("dexie", async (importOriginal) => {
  const actual = await importOriginal<typeof import("dexie")>();
  return {
    ...actual,
    liveQuery: (fn: () => Promise<unknown>) => ({
      subscribe: (observer: {
        next: (val: unknown) => void;
        error?: (err: unknown) => void;
      }) => {
        fn()
          .then((data) => observer.next(data))
          .catch((err) => observer.error?.(err));
        return { unsubscribe: vi.fn() };
      },
    }),
  };
});

vi.mock("../../../db/eventService", () => ({
  createGameEventTx: vi.fn(),
  clearEventDefinitionsCache: vi.fn(),
  isSportHydratedForUser: vi.fn().mockReturnValue(true),
}));

const rootReducer = combineReducers({
  match: matchReducer,
  presence: presenceReducer,
  ui: uiReducer,
  navigation: navigationReducer,
});

type RootState = ReturnType<typeof rootReducer>;

const initialMatchState = matchReducer(undefined, { type: "unknown" });

const createTestStore = (preloadedState?: Partial<RootState>) => {
  return configureStore({
    reducer: rootReducer,
    preloadedState: {
      match: {
        ...initialMatchState,
        activeMatchId: "test-id",
        activeTeamId: "team-123",
        isPeriodActive: true,
      },
      ...preloadedState,
    } as unknown as RootState,
  });
};

describe("TTAConsole Component", () => {
  const mockEventDefs = [
    {
      id: "def-pass",
      sportId: "sport-1",
      name: "Pass",
      shortName: "PS",
      isPositive: true,
      isEnabled: true,
    },
    {
      id: "def-goal",
      sportId: "sport-1",
      name: "Goal",
      score: 1,
      shortName: "GL",
      isPositive: true,
      isEnabled: true,
    },
    {
      id: "def-turnover",
      sportId: "sport-1",
      name: "Turnover",
      shortName: "TO",
      isPositive: false,
      isEnabled: true,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockPeriodActive = true;
    mockPeriodNumber = 1;
    mockInsideStoppage = false;
    mockStoppageStartedAt = null;
    mockStartTime.mockResolvedValue(undefined);
    mockPendingLocation = null;
    mockPendingShotLocation = null;

    vi.mocked(db.matches.get).mockResolvedValue({
      id: "test-id",
      tournamentId: "t-1",
      userId: "user-1",
    } as never);

    vi.mocked(db.tournaments.get).mockResolvedValue({
      id: "t-1",
      sportId: "sport-1",
    } as never);

    mockWhereEqualsToArray.mockReturnValue({
      toArray: vi.fn().mockResolvedValue(mockEventDefs),
    });

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValue(mockEventDefs);

    vi.mocked(db.matchlineups.get).mockResolvedValue({
      id: "player-1",
      matchId: "test-id",
      number: 7,
      playerRosterId: "roster-1",
      positionId: null,
    });

    vi.mocked(db.playerrosters.get).mockResolvedValue({
      id: "roster-1",
      teamId: "team-123",
      number: 7,
      playerId: "person-1",
      tournamentId: "t-1",
      createdAt: "",
      positionId: "",
    });

    vi.mocked(createGameEventTx).mockResolvedValue({
      id: "event-uuid-1",
      matchLineupId: "player-1",
      eventDefinitionId: "def-pass",
      periodNumber: 1,
      eventTimestamp: new Date().toISOString(),
      isLeadToGoal: false,
      createdAt: new Date().toISOString(),
      sequenceNumber: 1,
      isSynced: 0,
    });
  });

  test("renders TTAConsole components correctly with active match", () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    expect(screen.getByText(/TTA Match Recorder/i)).toBeDefined();
  });

  test("displays selected field position coordinates when pendingLocation is set", () => {
    mockPendingLocation = { locationX: 45.5, locationY: 80.0 };

    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    expect(screen.getByText(/Field Pos:/i)).toBeInTheDocument();
    expect(screen.getByText("[45.5%, 80%]")).toBeInTheDocument();
  });

  test("displays selected goal target coordinates when pendingShotLocation is set", () => {
    mockPendingShotLocation = { shotLocationX: 30.0, shotLocationY: 70.0 };

    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    expect(screen.getByText(/Goal Target:/i)).toBeInTheDocument();
    expect(screen.getByText("[30%, 70%]")).toBeInTheDocument();
  });

  test("resets action selection when switching tabs between POSITIVE and NEGATIVE", async () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    const enterBtn = screen.getByRole("button", { name: /Enter/i });
    expect(enterBtn).not.toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: /Negative/i }));

    expect(enterBtn).toBeDisabled();
  });

  test("successfully dispatches addRecentAction when ENTER is clicked", async () => {
    const store = createTestStore();

    mockRecordGameEvent.mockImplementationOnce(async ({ actionName }) => {
      store.dispatch(
        addRecentAction({
          id: "event-uuid-1",
          playerNumber: 7,
          actionName,
          isPositive: true,
          timestamp: new Date().toISOString(),
          matchLineupId: "player-1",
          eventDefinitionId: "def-pass",
          isLeadToGoal: false,
          isSynced: 0,
          periodNumber: 1,
        }),
      );
    });

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    const enterBtn = screen.getByRole("button", { name: /Enter/i });
    expect(enterBtn).not.toBeDisabled();

    fireEvent.click(enterBtn);

    await waitFor(() => {
      expect(store.getState().match.recentActions).toHaveLength(1);
    });

    expect(store.getState().match.recentActions[0].actionName).toBe("Pass");
    expect(store.getState().match.recentActions[0].playerNumber).toBe(7);
  });

  test("prevents rapid double submission when ENTER is clicked twice quickly", async () => {
    let resolveEvent: () => void;
    mockRecordGameEvent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEvent = resolve;
        }),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    const enterBtn = screen.getByRole("button", { name: /Enter/i });

    fireEvent.click(enterBtn);
    fireEvent.click(enterBtn);

    await waitFor(() => {
      expect(mockRecordGameEvent).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveEvent!();
    });

    expect(mockRecordGameEvent).toHaveBeenCalledTimes(1);
  });

  test("displays error alert if event recording fails", async () => {
    mockRecordGameEvent.mockRejectedValueOnce(
      new Error("Database write error"),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    const enterBtn = screen.getByRole("button", { name: /Enter/i });

    fireEvent.click(enterBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Database write error",
    );
  });

  test("resets selection and action states when period transitions", () => {
    const store = createTestStore();

    const { rerender } = render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    fireEvent.click(screen.getByText("Mock Player"));
    expect(screen.getByText("Selected: player-1")).toBeInTheDocument();

    mockPeriodNumber = 2;

    rerender(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    expect(screen.getByText("Selected: none")).toBeInTheDocument();
  });

  test("renders fallback message when activeMatchId is missing", () => {
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: {
        match: {
          ...initialMatchState,
          activeMatchId: null,
          activeTeamId: null,
        },
      } as unknown as RootState,
    });

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    expect(screen.getByText(/No active match/i)).toBeInTheDocument();
  });

  test("records events with default isLeadToGoal = false for all actions", async () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    const enterBtn = screen.getByRole("button", { name: /Enter/i });
    fireEvent.click(enterBtn);

    await waitFor(() => {
      expect(mockRecordGameEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          isLeadToGoal: false,
        }),
      );
    });
  });

  test("triggers handleFinalizeSuccess, resets match and presence states, and calls onCompleteMatch", () => {
    const onCompleteMatchMock = vi.fn();
    const store = createTestStore({
      match: {
        ...initialMatchState,
        activeMatchId: "test-id",
        activeTeamId: "team-123",
        isPeriodActive: true,
        homeScore: 5,
        guestScore: 3,
      },
      presence: {
        currentPeriod: 2,
        activeLineupIds: ["p1", "p2"],
        benchLineupIds: ["p3"],
        selectedStartingIds: ["p4"],
        activePlayersLimit: 7,
        maxPersonalFouls: null,
        isLoading: false,
      },
    });

    render(
      <Provider store={store}>
        <TTAConsole onCompleteMatch={onCompleteMatchMock} />
      </Provider>,
    );

    fireEvent.click(screen.getByText("Mock Finalize Success"));

    expect(onCompleteMatchMock).toHaveBeenCalledTimes(1);
    expect(store.getState().match.activeMatchId).toBeNull();
    expect(store.getState().presence.currentPeriod).toBe(1);
    expect(store.getState().presence.activeLineupIds).toEqual([]);
  });

  test("passes disabled=true to TTAPanel and field map element when isSubmitting is true during event recording", async () => {
    let resolveEvent: () => void;
    mockRecordGameEvent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEvent = resolve;
        }),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <TTAConsole />
      </Provider>,
    );

    // Select action and player
    const passBtn = await screen.findByText("Pass");
    fireEvent.click(passBtn);
    fireEvent.click(screen.getByText("Mock Player"));

    // Switch to Map tab to display the interactive field map
    const mapTabBtn = screen.getByRole("tab", { name: /Map/i });
    fireEvent.click(mapTabBtn);

    const fieldMapBtn = screen.getByRole("button", {
      name: /Field Location Map/i,
    });
    expect(fieldMapBtn).toBeEnabled();

    // Trigger event recording submission
    const enterBtn = screen.getByRole("button", { name: /Enter/i });
    fireEvent.click(enterBtn);

    // Verify field map button element becomes disabled during pending submission
    expect(fieldMapBtn).toBeDisabled();

    await act(async () => {
      resolveEvent!();
    });
  });
  describe("while the game clock is stopped", () => {
    const STOPPED_AT_MS = Date.parse("2026-09-03T10:05:00.000Z");

    const renderConsole = () => {
      const store = createTestStore();
      render(
        <Provider store={store}>
          <TTAConsole />
        </Provider>,
      );
      return store;
    };

    beforeEach(() => {
      mockInsideStoppage = true;
      mockStoppageStartedAt = new Date(STOPPED_AT_MS).toISOString();
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    test("keeps TTA recording available and submits via Enter (Clock Stopped)", async () => {
      renderConsole();

      const passBtn = await screen.findByText("Pass");
      expect(passBtn).toBeEnabled();
      fireEvent.click(passBtn);
      fireEvent.click(screen.getByText("Mock Player"));

      const enterBtn = screen.getByRole("button", {
        name: "Enter (Clock Stopped)",
      });
      expect(enterBtn).toBeEnabled();
      expect(enterBtn).toHaveClass("bg-amber-600");
      expect(enterBtn).not.toHaveClass("bg-blue-600");

      fireEvent.click(enterBtn);

      await waitFor(() => {
        expect(mockRecordGameEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            selectedPlayerId: "player-1",
            actionName: "Pass",
            eventDefinitionId: "def-pass",
          }),
        );
      });
    });

    test("highlights the TTA panel without disabling it", async () => {
      renderConsole();

      await screen.findByText("Pass");
      const tablist = screen.getByRole("tablist", {
        name: /Action and map tabs/i,
      });
      const panel = tablist.parentElement;
      expect(panel).toHaveClass("border-amber-500/70");
      expect(panel).not.toHaveClass("opacity-50");
      expect(screen.getByRole("tab", { name: /Positive/i })).toBeEnabled();
    });

    test("renders the Clock Stopped status bar with a live elapsed duration", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      vi.setSystemTime(STOPPED_AT_MS);

      renderConsole();

      const statusBar = screen.getByRole("status");
      expect(statusBar).toHaveAttribute("aria-live", "polite");
      expect(statusBar).toHaveTextContent(/Clock Stopped/i);
      expect(statusBar).toHaveTextContent(/Recording at stoppage time/i);

      const timer = within(statusBar).getByRole("timer");
      expect(timer).toHaveTextContent("00:00");

      act(() => {
        vi.advanceTimersByTime(14_000);
      });
      expect(timer).toHaveTextContent("00:14");

      act(() => {
        vi.advanceTimersByTime(51_000);
      });
      expect(timer).toHaveTextContent("01:05");
    });

    test("resumes the clock from the status bar", async () => {
      renderConsole();

      const resumeBtn = within(screen.getByRole("status")).getByRole("button", {
        name: "Resume Clock",
      });
      fireEvent.click(resumeBtn);

      await waitFor(() => {
        expect(mockStartTime).toHaveBeenCalledTimes(1);
      });
    });

    test("disables Resume Clock while a resume is in flight", async () => {
      let resolveStartTime: () => void = () => {};
      mockStartTime.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveStartTime = resolve;
          }),
      );

      renderConsole();

      const resumeBtn = screen.getByRole("button", { name: "Resume Clock" });
      fireEvent.click(resumeBtn);

      expect(resumeBtn).toBeDisabled();
      fireEvent.click(resumeBtn);
      expect(mockStartTime).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveStartTime();
      });

      expect(resumeBtn).toBeEnabled();
    });

    test("shows resume failures in the console error alert alongside the status bar", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockStartTime.mockRejectedValueOnce(new Error("Clock write failed"));

      renderConsole();

      fireEvent.click(screen.getByRole("button", { name: "Resume Clock" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Clock write failed",
      );
      expect(screen.getByRole("status")).toHaveTextContent(/Clock Stopped/i);
    });

    test("shows recording failures in the console error alert while stopped", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockRecordGameEvent.mockRejectedValueOnce(
        new Error("Database write error"),
      );

      renderConsole();

      fireEvent.click(await screen.findByText("Pass"));
      fireEvent.click(screen.getByText("Mock Player"));
      fireEvent.click(
        screen.getByRole("button", { name: "Enter (Clock Stopped)" }),
      );

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Database write error",
      );
      expect(screen.getByRole("status")).toBeInTheDocument();
    });

    test("does not render the status bar when the clock is running", () => {
      mockInsideStoppage = false;

      renderConsole();

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Resume Clock" }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Enter" })).toHaveClass(
        "bg-blue-600",
      );
    });

    test("does not render the status bar when the period is inactive", () => {
      mockPeriodActive = false;

      renderConsole();

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Enter" })).toBeDisabled();
    });
  });
});
