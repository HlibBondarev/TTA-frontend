import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import App from "../App";
import matchReducer from "../features/matches/store/matchSlice";
import presenceReducer from "../features/playerpresences/store/presenceSlice";
import uiReducer from "../store/slices/uiSlice";
import navigationReducer from "../store/slices/navigationSlice";
import { apiClient } from "../api/client";
import { sportService } from "../services/sportService";
import { teamService } from "../services/teamService";
import {
  hydrateMatchData,
  checkUnfinishedMatch,
  getMatchRecoveryState,
  recoverRecentActions,
  StaleUserError,
} from "../services/hydrationService";
import { eventDefinitionService } from "../services/eventDefinitionService";
import { userService } from "../services/userService";
import type { RootState } from "../store";
import type { AppCurrentView } from "../store/slices/navigationSlice";

let mockIsAuthenticated = true;
let mockUser = { email: "tester@tta.com", sub: "auth0|tester-123" };

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    get isAuthenticated() {
      return mockIsAuthenticated;
    },
    isLoading: false,
    getAccessTokenSilently: vi.fn().mockResolvedValue("mock-token"),
    loginWithRedirect: vi.fn(),
    logout: vi.fn(),
    get user() {
      return mockUser;
    },
  }),
}));

vi.mock("../api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("../services/sportService", () => ({
  sportService: {
    getSports: vi.fn(),
    getSportConfigurations: vi.fn(),
  },
}));

vi.mock("../services/teamService", () => ({
  teamService: {
    getTeamById: vi.fn(),
  },
}));

vi.mock("../services/userMatchService", () => ({
  userMatchService: {
    getCatchedMatches: vi.fn().mockResolvedValue([]),
    uncatchMatch: vi.fn(),
    addUserToTrackedMatch: vi.fn(),
  },
}));

vi.mock("../services/hydrationService", () => ({
  hydrateMatchData: vi
    .fn()
    .mockResolvedValue({ success: true, isOfflineFallback: false }),
  checkUnfinishedMatch: vi.fn().mockResolvedValue(null),
  discardUnfinishedMatch: vi.fn().mockResolvedValue(undefined),
  getMatchRecoveryState: vi
    .fn()
    .mockResolvedValue({ recoveredPeriod: 2, activePlayersLimit: 5 }),
  recoverRecentActions: vi.fn().mockResolvedValue([]),
  StaleUserError: class StaleUserError extends Error {
    constructor(message = "Operation aborted due to user account change.") {
      super(message);
      this.name = "StaleUserError";
    }
  },
}));

vi.mock("../services/tournamentService", () => ({
  tournamentService: {
    getTournaments: vi.fn().mockResolvedValue([]),
    getTournamentTeams: vi.fn().mockResolvedValue([]),
    getTournamentMatches: vi.fn().mockResolvedValue([]),
    getTeamRoster: vi.fn().mockResolvedValue([]),
    getMatchLineup: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../services/userService", () => ({
  userService: {
    getCurrentUser: vi.fn().mockResolvedValue({ isGlobalAdmin: false }),
  },
}));

vi.mock("../services/syncService", () => ({
  processSyncQueue: vi.fn().mockResolvedValue(0),
  waitForActiveSyncRun: vi.fn().mockResolvedValue(undefined),
  getMatchSyncStatus: vi.fn().mockResolvedValue({
    readyPeriodNumbers: [],
    readyItemCount: 0,
    inProgressItemCount: 0,
    queuedItemCount: 0,
  }),
  syncCompletedMatchPeriods: vi.fn().mockResolvedValue({
    processedQueueItems: 0,
    uploadedPeriodNumbers: [],
  }),
  isSyncInProgress: () => false,
  subscribeSyncInProgress: () => () => undefined,
}));

vi.mock("../services/eventDefinitionService", () => ({
  eventDefinitionService: {
    getAvailableForSport: vi.fn().mockResolvedValue([]),
    savePreset: vi.fn().mockResolvedValue(undefined),
    createCustom: vi.fn().mockResolvedValue({}),
    softDeleteCustom: vi.fn().mockResolvedValue(undefined),
  },
}));

type TestState = {
  match?: Partial<RootState["match"]>;
  presence?: Partial<RootState["presence"]>;
  ui?: Partial<RootState["ui"]>;
  navigation?: Partial<RootState["navigation"]>;
};

const createTestStore = (preloadedState?: TestState) => {
  return configureStore({
    reducer: {
      match: matchReducer,
      presence: presenceReducer,
      ui: uiReducer,
      navigation: navigationReducer,
    },
    preloadedState: preloadedState as unknown as RootState,
  });
};

describe("App Bootstrapping Component", () => {
  const mockSports = [
    {
      id: "sport-1",
      name: "Water Polo",
      shortName: "WP",
      defaultConfigId: "config-1",
    },
  ];

  const mockConfigs = [
    {
      id: "config-1",
      sportId: "sport-1",
      usesCleanTime: true,
      periodsCount: 4,
      periodDurationMinutes: 8,
      fieldSize: "30x20",
      rosterLimit: 13,
      lineupLimit: 7,
      activePlayersLimit: 5,
    },
  ];

  const mockDefinitions = [
    {
      id: "def-1",
      name: "Goal",
      score: 1,
      shortName: "G",
      isPositive: true,
      isEnabled: true,
      sortOrder: 1,
    },
  ];

  const mockMatch = {
    id: "new-match-id-123",
    homeTeamId: "team-home-1",
    guestTeamId: "team-guest-2",
  };

  const mockHomeTeam = { id: "team-home-1", name: "Home Squad" };
  const mockGuestTeam = { id: "team-guest-2", name: "Guest Squad" };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(eventDefinitionService.getAvailableForSport)
      .mockReset()
      .mockResolvedValue(mockDefinitions);
    mockIsAuthenticated = true;
    mockUser = { email: "tester@tta.com", sub: "auth0|tester-123" };
  });

  it("should prevent tab unload when match session is active even during breaks", async () => {
    const store = createTestStore({
      match: {
        isPeriodActive: false,
        activeMatchId: "m-123",
        activeTeamId: "t-123",
      },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    await waitFor(() => {
      const event = new Event("beforeunload", {
        cancelable: true,
      }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });
  });

  it("should render Auth Gate Login screen when user is unauthenticated", async () => {
    mockIsAuthenticated = false;

    const store = createTestStore();

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("button", { name: /Log In \/ Register/i }),
    ).toBeDefined();
  });

  it("should render MainDashboard when user is authenticated and navigation view is HUB", async () => {
    const store = createTestStore({
      navigation: { currentView: "HUB" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(await screen.findByText("TTA Hub Navigation")).toBeDefined();
    expect(screen.getByText("tester@tta.com")).toBeDefined();
  });

  it("should render MainDashboard when user is authenticated and navigation view is AUTH_GATE", async () => {
    const store = createTestStore({
      navigation: { currentView: "AUTH_GATE" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(await screen.findByText("TTA Hub Navigation")).toBeDefined();
  });

  it("should render TournamentsView when navigation view is TOURNAMENTS", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    const store = createTestStore({
      navigation: { currentView: "TOURNAMENTS" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Tournaments" }),
    ).toBeDefined();
    expect(await screen.findByText("No tournaments found.")).toBeDefined();
  });

  it("should render TTAConsole when navigation view is CONSOLE", async () => {
    const store = createTestStore({
      navigation: { currentView: "CONSOLE" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(await screen.findByText("TTA Match Recorder")).toBeDefined();
  });

  it("should navigate from Hub to MatchSetupWizard when clicking Quick Start Match card", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );

    const store = createTestStore({
      navigation: { currentView: "HUB" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    fireEvent.click(await screen.findByText("Quick Start Match"));

    expect(await screen.findByText("Match Setup Wizard")).toBeDefined();
  });

  it("should execute quick start flow with team selection, hydrate data with authenticated userId, set match and team IDs in Redux, and render TTAConsole", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );

    vi.mocked(apiClient.post).mockResolvedValueOnce(mockMatch);
    vi.mocked(apiClient.get).mockResolvedValueOnce(mockMatch);
    vi.mocked(teamService.getTeamById)
      .mockResolvedValueOnce(
        mockHomeTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      )
      .mockResolvedValueOnce(
        mockGuestTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      );

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("button", { name: /Periods: 4/i }),
    ).toBeDefined();

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Home Squad/i }));

    fireEvent.click(
      await screen.findByRole("button", { name: /Start Tracking Match/i }),
    );

    await waitFor(() => {
      expect(hydrateMatchData).toHaveBeenCalledWith(
        expect.any(String),
        "team-home-1",
        "auth0|tester-123",
        expect.any(Function),
      );
      expect(store.getState().presence.activePlayersLimit).toBe(5);
      expect(store.getState().match.activeMatchId).not.toBeNull();
      expect(store.getState().match.activeTeamId).toBe("team-home-1");
    });

    expect(await screen.findByText("TTA Match Recorder")).toBeDefined();
  });

  it("should resume interrupted match session directly from IndexedDB without calling hydrateMatchData and recover recent actions", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-interrupted",
      homeTeamId: "team-home-99",
      userId: "auth0|tester-123",
    } as unknown as Awaited<ReturnType<typeof checkUnfinishedMatch>>);

    vi.mocked(recoverRecentActions).mockResolvedValueOnce([
      {
        id: "evt-1",
        playerNumber: 7,
        actionName: "Goal",
        isPositive: true,
        timestamp: "2026-06-01T10:00:00Z",
        matchLineupId: "l-1",
        eventDefinitionId: "def-1",
        isLeadToGoal: true,
        isSynced: 1,
        periodNumber: 1,
      },
    ]);

    const store = createTestStore({
      navigation: { currentView: "HUB" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Resume Match/i }));

    await waitFor(() => {
      expect(hydrateMatchData).not.toHaveBeenCalled();
      expect(getMatchRecoveryState).toHaveBeenCalledWith(
        "m-interrupted",
        "team-home-99",
      );
      expect(recoverRecentActions).toHaveBeenCalledWith("m-interrupted");
      expect(store.getState().presence.currentPeriod).toBe(2);
      expect(store.getState().presence.activePlayersLimit).toBe(5);
      expect(store.getState().match.activeMatchId).toBe("m-interrupted");
      expect(store.getState().match.activeTeamId).toBe("team-home-99");
      expect(store.getState().match.recentActions).toHaveLength(1);
      expect(store.getState().match.recentActions[0].actionName).toBe("Goal");
    });
  });

  it("should not set active match or team in Redux if hydration throws an error during Quick Start", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(mockMatch);
    vi.mocked(apiClient.get).mockResolvedValueOnce(mockMatch);
    vi.mocked(teamService.getTeamById)
      .mockResolvedValueOnce(
        mockHomeTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      )
      .mockResolvedValueOnce(
        mockGuestTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      );

    vi.mocked(hydrateMatchData).mockRejectedValueOnce(
      new Error("401 Unauthorized"),
    );

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Home Squad/i }));

    fireEvent.click(
      await screen.findByRole("button", { name: /Start Tracking Match/i }),
    );

    await waitFor(() => {
      expect(hydrateMatchData).toHaveBeenCalled();
      expect(store.getState().match.activeMatchId).toBeNull();
      expect(store.getState().match.activeTeamId).toBeNull();
      expect(screen.getByRole("alert")).toBeDefined();
      expect(screen.getByText("401 Unauthorized")).toBeDefined();
    });
  });

  it("should abort session activation and log warning if hydrateMatchData throws StaleUserError due to account switch", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );
    vi.mocked(apiClient.post).mockResolvedValueOnce(mockMatch);
    vi.mocked(apiClient.get).mockResolvedValueOnce(mockMatch);
    vi.mocked(teamService.getTeamById)
      .mockResolvedValueOnce(
        mockHomeTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      )
      .mockResolvedValueOnce(
        mockGuestTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      );

    vi.mocked(hydrateMatchData).mockRejectedValueOnce(new StaleUserError());

    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Home Squad/i }));

    fireEvent.click(
      await screen.findByRole("button", { name: /Start Tracking Match/i }),
    );

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Account changed during Quick Start hydration. Aborting session activation.",
      );
      expect(store.getState().match.activeMatchId).toBeNull();
      expect(store.getState().match.activeTeamId).toBeNull();
    });

    consoleSpy.mockRestore();
  });

  it("should not set active match or team in Redux if getMatchRecoveryState throws an error during session recovery", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-interrupted-failed",
      homeTeamId: "team-home-99",
      userId: "auth0|tester-123",
    } as unknown as Awaited<ReturnType<typeof checkUnfinishedMatch>>);

    vi.mocked(getMatchRecoveryState).mockRejectedValueOnce(
      new Error("IndexedDB recovery error"),
    );

    const store = createTestStore({
      navigation: { currentView: "HUB" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Resume Match/i }));

    await waitFor(() => {
      expect(hydrateMatchData).not.toHaveBeenCalled();
      expect(getMatchRecoveryState).toHaveBeenCalledWith(
        "m-interrupted-failed",
        "team-home-99",
      );
      expect(store.getState().match.activeMatchId).toBeNull();
      expect(store.getState().match.activeTeamId).toBeNull();
    });
  });

  it("should abort setting active match if user changes while hydrateMatchData is in-flight during handleQuickStart", async () => {
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );

    vi.mocked(apiClient.post).mockResolvedValueOnce(mockMatch);
    vi.mocked(apiClient.get).mockResolvedValueOnce(mockMatch);
    vi.mocked(teamService.getTeamById)
      .mockResolvedValueOnce(
        mockHomeTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      )
      .mockResolvedValueOnce(
        mockGuestTeam as unknown as Awaited<
          ReturnType<typeof teamService.getTeamById>
        >,
      );

    let resolveHydrate: (val: {
      success: boolean;
      isOfflineFallback: boolean;
    }) => void;
    const hydratePromise = new Promise<{
      success: boolean;
      isOfflineFallback: boolean;
    }>((resolve) => {
      resolveHydrate = resolve;
    });

    vi.mocked(hydrateMatchData).mockReturnValueOnce(hydratePromise);

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    const { rerender } = render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Home Squad/i }));

    fireEvent.click(
      await screen.findByRole("button", { name: /Start Tracking Match/i }),
    );

    await waitFor(() => {
      expect(hydrateMatchData).toHaveBeenCalledWith(
        expect.any(String),
        "team-home-1",
        "auth0|tester-123",
        expect.any(Function),
      );
    });

    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    mockIsAuthenticated = true;
    mockUser = { email: "otheruser@tta.com", sub: "auth0|other-user" };
    rerender(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    resolveHydrate!({ success: true, isOfflineFallback: false });

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Account changed during Quick Start hydration. Aborting session activation.",
      );
    });

    expect(store.getState().match.activeMatchId).toBeNull();
    expect(store.getState().match.activeTeamId).toBeNull();
    consoleSpy.mockRestore();
  });

  it("should abort setting active match if user identity changes while getMatchRecoveryState is in-flight during handleResumeMatch", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-interrupted-stale",
      homeTeamId: "team-home-99",
      userId: "auth0|tester-123",
    } as unknown as Awaited<ReturnType<typeof checkUnfinishedMatch>>);

    let resolveRecovery: (val: {
      recoveredPeriod: number;
      activePlayersLimit: number;
    }) => void;
    const recoveryPromise = new Promise<{
      recoveredPeriod: number;
      activePlayersLimit: number;
    }>((resolve) => {
      resolveRecovery = resolve;
    });

    vi.mocked(getMatchRecoveryState).mockReturnValueOnce(
      recoveryPromise as unknown as ReturnType<typeof getMatchRecoveryState>,
    );

    const store = createTestStore({
      navigation: { currentView: "HUB" },
    });

    const { rerender } = render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Resume Match/i }));

    await waitFor(() => {
      expect(getMatchRecoveryState).toHaveBeenCalledWith(
        "m-interrupted-stale",
        "team-home-99",
      );
    });

    mockIsAuthenticated = true;
    mockUser = { email: "otheruser@tta.com", sub: "auth0|other-user" };
    rerender(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    resolveRecovery!({ recoveredPeriod: 2, activePlayersLimit: 5 });

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Account changed during match recovery. Aborting session resumption.",
      );
    });

    expect(store.getState().match.activeMatchId).toBeNull();
    expect(store.getState().match.activeTeamId).toBeNull();

    consoleSpy.mockRestore();
  });

  it("confirms zero actions without saving preset and unlocks Quick Start match button", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport)
      .mockReset()
      .mockResolvedValue([]);
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("button", { name: /Periods: 4/i }),
    ).toBeDefined();

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Confirm$/i }));

    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();

    expect(
      await screen.findByRole("button", { name: /Start Tracking Match/i }),
    ).toBeDefined();
  });

  it("keeps Step 3 unconfirmed when zero-action confirmation is cancelled in Quick Start", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport)
      .mockReset()
      .mockResolvedValue([]);
    vi.mocked(sportService.getSports).mockResolvedValueOnce(mockSports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce(
      mockConfigs,
    );

    const store = createTestStore({
      navigation: { currentView: "QUICK_START" },
    });

    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );

    expect(
      await screen.findByRole("button", { name: /Periods: 4/i }),
    ).toBeDefined();

    fireEvent.click(
      await screen.findByRole("button", { name: /Confirm Active Preset/i }),
    );

    fireEvent.click(await screen.findByRole("button", { name: /Cancel/i }));

    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /Save Preset to Continue/i }),
    ).toBeDefined();
  });

  describe("Match Studio access", () => {
    const getCurrentUser = vi.mocked(userService.getCurrentUser);
    const ADMIN = { isGlobalAdmin: true };

    const renderApp = async (currentView: AppCurrentView = "MATCH_STUDIO") => {
      const store = createTestStore({ navigation: { currentView } });
      // React skips an element that is still the same object, so each render needs a new one.
      const createApp = () => (
        <Provider store={store}>
          <App />
        </Provider>
      );
      const { rerender } = render(createApp());
      await act(async () => {});
      return () => act(async () => rerender(createApp()));
    };

    const queryStudio = () =>
      screen.queryByRole("status", { name: "Local engine status" });
    const queryHub = () => screen.queryByText("TTA Hub Navigation");

    beforeEach(() => {
      getCurrentUser.mockReset().mockResolvedValue(ADMIN);
      // No local engine runs next to the tests.
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      );
    });

    afterEach(() => {
      getCurrentUser.mockReset().mockResolvedValue({ isGlobalAdmin: false });
      vi.unstubAllGlobals();
    });

    it("should open the workspace in the full desktop width for a global administrator", async () => {
      await renderApp();

      expect(queryStudio()).toHaveTextContent("Disconnected");
      expect(queryStudio()?.closest(String.raw`.max-w-\[1600px\]`)).toHaveClass(
        "w-full",
        "mx-auto",
      );
      expect(queryStudio()?.closest(".max-w-sm")).toBeNull();
      expect(queryHub()).not.toBeInTheDocument();
    });

    it.each([{ isGlobalAdmin: false }, {}])(
      "should show the dashboard instead for the role %o",
      async (role) => {
        getCurrentUser.mockResolvedValue(role);

        await renderApp();

        expect(queryHub()).toBeInTheDocument();
        expect(queryStudio()).not.toBeInTheDocument();
      },
    );

    it("should show the dashboard when the role lookup fails", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      getCurrentUser.mockRejectedValue(new Error("Network down"));

      await renderApp();

      expect(queryHub()).toBeInTheDocument();
      expect(queryStudio()).not.toBeInTheDocument();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      warnSpy.mockRestore();
    });

    it("should stay closed until the role is confirmed", async () => {
      let confirmRole: (role: typeof ADMIN) => void = () => {};
      getCurrentUser.mockImplementation(
        () =>
          new Promise((resolve) => {
            confirmRole = resolve;
          }),
      );
      await renderApp();
      expect(queryHub()).toBeInTheDocument();
      expect(queryStudio()).not.toBeInTheDocument();

      await act(async () => confirmRole(ADMIN));

      expect(queryStudio()).toBeInTheDocument();
    });

    it("should close as soon as another account signs in", async () => {
      const rerenderApp = await renderApp();
      expect(queryStudio()).toBeInTheDocument();

      getCurrentUser.mockResolvedValue({ isGlobalAdmin: false });
      mockUser = { email: "coach@tta.com", sub: "auth0|coach-1" };
      await rerenderApp();

      expect(queryStudio()).not.toBeInTheDocument();
      expect(queryHub()).toBeInTheDocument();
    });

    it("should lead from the hub card to the workspace and back", async () => {
      await renderApp("HUB");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Match Studio/ }));
      });
      expect(queryStudio()).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Back to Menu/ }));
      });

      expect(queryHub()).toBeInTheDocument();
    });
  });
});
