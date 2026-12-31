import { vi, describe, test, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { MatchResultModal } from "../components/MatchResultModal";
import matchReducer, { type MatchState } from "../store/matchSlice";
import navigationReducer, {
  type NavigationState,
} from "../../../store/slices/navigationSlice";
import { matchFinalizationService } from "../../../services/matchFinalizationService";
import { reportService } from "../../../services/reportService";
import { apiClient } from "../../../api/client";

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    user: { sub: "test-user-id", email: "test@example.com" },
    isAuthenticated: true,
  }),
}));

vi.mock("../../../services/matchFinalizationService", () => ({
  matchFinalizationService: {
    finalizeMatch: vi.fn(),
  },
}));

vi.mock("../../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

vi.mock("../../../services/reportService", () => ({
  reportService: {
    getTeamSummaryReport: vi.fn(),
    getPlayerDetailedReport: vi.fn(),
  },
}));

vi.mock("../components/MatchReportModal", () => ({
  MatchReportModal: ({
    isOpen,
    playground,
    shotMap,
    reviewVideoUrl,
    onClose,
  }: {
    isOpen: boolean;
    playground?: string | null;
    shotMap?: string | null;
    reviewVideoUrl?: string | null;
    onClose: () => void;
  }) =>
    isOpen ? (
      <div data-testid="report-modal">
        Team TTA Summary Report
        {playground && (
          <span data-testid="modal-playground">Playground: {playground}</span>
        )}
        {shotMap && <span data-testid="modal-shotmap">ShotMap: {shotMap}</span>}
        <span>Video: {String(reviewVideoUrl)}</span>
        <button type="button" onClick={onClose}>
          Close Report
        </button>
      </div>
    ) : null,
}));

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    matches: {
      get: vi.fn(),
      update: vi.fn(),
    },
    tournaments: {
      get: vi.fn(),
    },
    sportconfigurations: {
      get: vi.fn(),
    },
    matchlineups: {
      where: vi.fn(),
    },
    playerrosters: {
      where: vi.fn(),
    },
    eventdefinitions: {
      toArray: vi.fn(),
    },
    gameevents: {
      where: vi.fn(),
    },
  },
}));

import { db } from "../../../db/ttaDatabase";

/** Server match without a recorded result (the default lookup outcome). */
const UNSCORED_SERVER_MATCH = {
  id: "test-match-123",
  homeTeamId: "home-team-id",
  guestTeamId: "guest-team-id",
  tournamentId: "tour-1",
  homeScore: null,
  guestScore: null,
  temperature: null,
};

const setupDefaultDbMocks = () => {
  vi.mocked(db.matches.get).mockResolvedValue({
    id: "test-match-123",
    homeTeamId: "home-team-id",
    guestTeamId: "guest-team-id",
    tournamentId: "tour-1",
  } as unknown as Record<string, unknown>);

  vi.mocked(db.matches.update).mockResolvedValue(1 as never);

  vi.mocked(apiClient.get).mockResolvedValue(UNSCORED_SERVER_MATCH);

  vi.mocked(db.tournaments.get).mockResolvedValue({
    id: "tour-1",
    configurationId: "config-1",
  } as unknown as Record<string, unknown>);

  vi.mocked(db.sportconfigurations.get).mockResolvedValue({
    id: "config-1",
    playground: "<svg>court</svg>",
    shotMap: "<svg>goal</svg>",
  } as unknown as Record<string, unknown>);

  vi.mocked(db.matchlineups.where).mockReturnValue({
    equals: vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as ReturnType<typeof db.matchlineups.where>);

  vi.mocked(db.playerrosters.where).mockReturnValue({
    anyOf: vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as ReturnType<typeof db.playerrosters.where>);

  vi.mocked(db.eventdefinitions.toArray).mockResolvedValue([]);

  vi.mocked(db.gameevents.where).mockReturnValue({
    anyOf: vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as ReturnType<typeof db.gameevents.where>);
};

const getSubmitButton = () =>
  screen.getByRole("button", { name: "Confirm & Submit" });

/** Waits until the recorded-result check settles and submission is enabled. */
const waitForResultCheck = async () => {
  await waitFor(() => {
    expect(getSubmitButton()).not.toBeDisabled();
  });
};

const createTestStore = (
  preloadedMatchState: Partial<MatchState> = {},
  preloadedNavigationState: Partial<NavigationState> = {},
) => {
  const initialNavigationState: NavigationState = {
    currentView: "QUICK_START",
    ...preloadedNavigationState,
  };

  return configureStore({
    reducer: {
      match: matchReducer,
      navigation: navigationReducer,
    },
    preloadedState: {
      match: {
        activeMatchId: "test-match-123",
        activeTeamId: "home-team-id",
        periodNumber: 4,
        homeScore: 8,
        guestScore: 5,
        isPeriodActive: false,
        isInsideStoppage: false,
        stoppageStartedAt: null,
        isPeriodEnded: true,
        globalSequenceNumber: 10,
        recentActions: [],
        hydrationVersion: 0,
        ...preloadedMatchState,
      },
      navigation: initialNavigationState,
    },
  });
};

describe("MatchResultModal Component", () => {
  const mockOnClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultDbMocks();
  });

  test("should render nothing when isOpen is false", () => {
    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={false} onClose={mockOnClose} />
      </Provider>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("should render modal and fallback to scores from Redux when IndexedDB has no lineup events", async () => {
    const store = createTestStore({ homeScore: 12, guestScore: 7 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Match Result Finalization")).toBeInTheDocument();

    const inputs = screen.getAllByRole("textbox");
    await waitFor(() => {
      expect(inputs[0]).toHaveValue("12");
      expect(inputs[1]).toHaveValue("7");
    });
  });

  test("should fallback to scores from Redux when IndexedDB events exist but contain no Goal-definition events", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
    } as unknown as Record<string, unknown>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([
            { id: "lineup-home-1", playerRosterId: "roster-home-1" },
          ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerrosters.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([{ id: "roster-home-1", teamId: "home-team-id" }]),
      }),
    } as unknown as ReturnType<typeof db.playerrosters.where>);

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValueOnce([
      { id: "def-steal", name: "Steal", isPositive: true },
      { id: "def-goal", name: "Goal", isPositive: true, score: 1 },
    ] as unknown as Record<string, unknown>[]);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([
            { matchLineupId: "lineup-home-1", eventDefinitionId: "def-steal" },
          ]),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const store = createTestStore({ homeScore: 8, guestScore: 5 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("8");
      expect(inputs[1]).toHaveValue("5");
    });
  });

  test("should preserve user manual score edits if user interacts before initial score calculation completes", async () => {
    let resolveEvents: (value: unknown) => void;
    const eventsPromise = new Promise((resolve) => {
      resolveEvents = resolve;
    });

    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
    } as unknown as Record<string, unknown>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([
            { id: "lineup-home-1", playerRosterId: "roster-home-1" },
          ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerrosters.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi
          .fn()
          .mockResolvedValue([{ id: "roster-home-1", teamId: "home-team-id" }]),
      }),
    } as unknown as ReturnType<typeof db.playerrosters.where>);

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValueOnce([
      { id: "def-goal-pos", name: "Goal", isPositive: true, score: 1 },
    ] as unknown as Record<string, unknown>[]);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockReturnValue(eventsPromise),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const store = createTestStore({ homeScore: 0, guestScore: 0 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).not.toBeDisabled();
    });

    fireEvent.change(inputs[0], { target: { value: "99" } });
    expect(inputs[0]).toHaveValue("99");

    resolveEvents!([
      { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal-pos" },
      { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal-pos" },
      { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal-pos" },
    ]);

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("99");
    });
  });

  test("should auto-calculate initial scores from positive and negative Goal events in IndexedDB", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
    } as unknown as Record<string, unknown>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "lineup-home-1", playerRosterId: "roster-home-1" },
          { id: "lineup-guest-gk", playerRosterId: "roster-guest-gk" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerrosters.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "roster-home-1", teamId: "home-team-id" },
          { id: "roster-guest-gk", teamId: "guest-team-id" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.playerrosters.where>);

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValueOnce([
      { id: "def-goal-pos", name: "Goal", isPositive: true, score: 1 },
      { id: "def-goal-neg", name: "Goal", isPositive: false, score: 1 },
    ] as unknown as Record<string, unknown>[]);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal-pos" },
          { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal-pos" },
          {
            matchLineupId: "lineup-guest-gk",
            eventDefinitionId: "def-goal-neg",
          },
          {
            matchLineupId: "lineup-guest-gk",
            eventDefinitionId: "def-goal-pos",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const store = createTestStore({ homeScore: 0, guestScore: 0 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("3");
      expect(inputs[1]).toHaveValue("1");
    });
  });

  test("should sum multi-point scores for positive, negative and zero-score events", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
    } as unknown as Record<string, unknown>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "lineup-home-1", playerRosterId: "roster-home-1" },
          { id: "lineup-guest-gk", playerRosterId: "roster-guest-gk" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerrosters.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "roster-home-1", teamId: "home-team-id" },
          { id: "roster-guest-gk", teamId: "guest-team-id" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.playerrosters.where>);

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValueOnce([
      { id: "def-two", name: "Basket", isPositive: true, score: 2 },
      { id: "def-three", name: "Long Range", isPositive: true, score: 3 },
      {
        id: "def-conceded-three",
        name: "Conceded",
        isPositive: false,
        score: 3,
      },
      {
        id: "def-conceded-two",
        name: "Conceded 2",
        isPositive: false,
        score: 2,
      },
      { id: "def-zero", name: "Goal", isPositive: true, score: 0 },
    ] as unknown as Record<string, unknown>[]);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { matchLineupId: "lineup-home-1", eventDefinitionId: "def-two" },
          { matchLineupId: "lineup-home-1", eventDefinitionId: "def-three" },
          { matchLineupId: "lineup-home-1", eventDefinitionId: "def-zero" },
          // Conceded by the guest keeper: points go to the home team
          {
            matchLineupId: "lineup-guest-gk",
            eventDefinitionId: "def-conceded-three",
          },
          // Conceded by a home player: points go to the guest team
          {
            matchLineupId: "lineup-home-1",
            eventDefinitionId: "def-conceded-two",
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const store = createTestStore({ homeScore: 0, guestScore: 0 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("8");
      expect(inputs[1]).toHaveValue("2");
    });
  });

  test("should treat event.score as authoritative over definition.score while preserving definition polarity", async () => {
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
    } as unknown as Record<string, unknown>);

    vi.mocked(db.matchlineups.where).mockReturnValueOnce({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "lineup-home-1", playerRosterId: "roster-home-1" },
          { id: "lineup-guest-gk", playerRosterId: "roster-guest-gk" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.playerrosters.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          { id: "roster-home-1", teamId: "home-team-id" },
          { id: "roster-guest-gk", teamId: "guest-team-id" },
        ]),
      }),
    } as unknown as ReturnType<typeof db.playerrosters.where>);

    vi.mocked(db.eventdefinitions.toArray).mockResolvedValueOnce([
      {
        id: "def-zero-default",
        name: "Bonus Play",
        isPositive: true,
        score: 0,
      },
      { id: "def-three-default", name: "Shot", isPositive: true, score: 3 },
      { id: "def-neg-default", name: "Conceded", isPositive: false, score: 1 },
    ] as unknown as Record<string, unknown>[]);

    vi.mocked(db.gameevents.where).mockReturnValueOnce({
      anyOf: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          // Authoritative event score (4) overrides zero definition score
          {
            matchLineupId: "lineup-home-1",
            eventDefinitionId: "def-zero-default",
            score: 4,
          },
          // Authoritative event score (0) overrides positive definition score (3)
          {
            matchLineupId: "lineup-home-1",
            eventDefinitionId: "def-three-default",
            score: 0,
          },
          // Undefined event score falls back to definition score (3)
          {
            matchLineupId: "lineup-home-1",
            eventDefinitionId: "def-three-default",
          },
          // Authoritative event score (2) with negative definition polarity adds 2 to guest
          {
            matchLineupId: "lineup-home-1",
            eventDefinitionId: "def-neg-default",
            score: 2,
          },
        ]),
      }),
    } as unknown as ReturnType<typeof db.gameevents.where>);

    const store = createTestStore({ homeScore: 0, guestScore: 0 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("7");
      expect(inputs[1]).toHaveValue("2");
    });
  });

  test("should increment and decrement scores using stepper buttons", async () => {
    const store = createTestStore({ homeScore: 2, guestScore: 0 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const stepperButtons = screen.getAllByRole("button", { name: /[+-]/ });
    const homeMinus = stepperButtons[0];
    const homePlus = stepperButtons[1];
    const guestMinus = stepperButtons[2];

    const inputs = screen.getAllByRole("textbox");

    await waitFor(() => {
      expect(inputs[0]).toHaveValue("2");
    });

    fireEvent.click(homePlus);
    expect(inputs[0]).toHaveValue("3");

    fireEvent.click(homeMinus);
    expect(inputs[0]).toHaveValue("2");

    fireEvent.click(guestMinus);
    expect(inputs[1]).toHaveValue("0");
  });

  test("should disable submit button when scores are invalid", async () => {
    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");
    const submitBtn = screen.getByRole("button", { name: "Confirm & Submit" });

    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    fireEvent.change(inputs[0], { target: { value: "-3" } });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(inputs[0], { target: { value: "abc" } });
    expect(submitBtn).toBeDisabled();
  });

  test("should validate optional temperature input correctly", async () => {
    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");
    const tempInput = inputs[2];
    const submitBtn = screen.getByRole("button", { name: "Confirm & Submit" });

    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    fireEvent.change(tempInput, { target: { value: "invalid-temp" } });
    expect(submitBtn).toBeDisabled();
    expect(
      screen.getByText("Enter a valid numeric temperature value."),
    ).toBeInTheDocument();

    fireEvent.change(tempInput, { target: { value: "26.5" } });
    expect(submitBtn).not.toBeDisabled();
    expect(
      screen.queryByText("Enter a valid numeric temperature value."),
    ).toBeNull();
  });

  test("should reject hexadecimal string as temperature input", async () => {
    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    const inputs = screen.getAllByRole("textbox");
    const tempInput = inputs[2];
    const submitBtn = screen.getByRole("button", { name: "Confirm & Submit" });

    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    fireEvent.change(tempInput, { target: { value: "0x10" } });
    expect(submitBtn).toBeDisabled();
    expect(
      screen.getByText("Enter a valid numeric temperature value."),
    ).toBeInTheDocument();
  });

  test("should trigger match finalization pipeline, keep match in Redux, and display report modal with sport configuration SVGs on successful submit", async () => {
    vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
      undefined,
    );
    vi.mocked(reportService.getTeamSummaryReport).mockResolvedValueOnce([]);

    const store = createTestStore({ homeScore: 10, guestScore: 8 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    await waitForResultCheck();

    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[2], { target: { value: "24.0" } });

    fireEvent.click(getSubmitButton());

    await waitFor(() => {
      expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledWith({
        matchId: "test-match-123",
        activeTeamId: "home-team-id",
        homeScore: 10,
        guestScore: 8,
        temperature: 24.0,
        userId: "test-user-id",
        skipResultUpdate: false,
      });
    });

    expect(store.getState().match.activeMatchId).toBe("test-match-123");

    await waitFor(() => {
      expect(screen.getByText("Team TTA Summary Report")).toBeInTheDocument();
      expect(screen.getByTestId("modal-playground")).toHaveTextContent(
        "Playground: <svg>court</svg>",
      );
      expect(screen.getByTestId("modal-shotmap")).toHaveTextContent(
        "ShotMap: <svg>goal</svg>",
      );
    });
  });

  test("should reset Redux state, switch navigation to MY_MATCHES, and call onClose when report modal is closed after finalization", async () => {
    vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
      undefined,
    );
    vi.mocked(reportService.getTeamSummaryReport).mockResolvedValueOnce([]);

    const store = createTestStore({ homeScore: 10, guestScore: 8 });
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    await waitForResultCheck();
    fireEvent.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByText("Team TTA Summary Report")).toBeInTheDocument();
    });

    const closeReportBtn = screen.getByRole("button", {
      name: /Close Report/i,
    });
    fireEvent.click(closeReportBtn);

    expect(store.getState().match.activeMatchId).toBeNull();
    expect(store.getState().navigation.currentView).toBe("MY_MATCHES");
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  test("should display error message alert when finalization service fails", async () => {
    vi.mocked(matchFinalizationService.finalizeMatch).mockRejectedValueOnce(
      new Error("Network timeout during sync"),
    );

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    await waitForResultCheck();
    fireEvent.click(getSubmitButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Network timeout during sync");

    expect(store.getState().match.activeMatchId).toBe("test-match-123");
  });

  test("should display error message alert when finalizeMatch rejects due to match lock", async () => {
    vi.mocked(matchFinalizationService.finalizeMatch).mockRejectedValueOnce(
      new Error(
        "Cannot finalize match test-match-123: match is currently locked for finalization.",
      ),
    );

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    await waitForResultCheck();
    fireEvent.click(getSubmitButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Cannot finalize match test-match-123: match is currently locked for finalization.",
    );
    expect(store.getState().match.activeMatchId).toBe("test-match-123");
  });

  test("should display friendly timeout message when finalization request is aborted", async () => {
    const abortError = new Error("signal is aborted without reason");
    abortError.name = "AbortError";

    vi.mocked(matchFinalizationService.finalizeMatch).mockRejectedValueOnce(
      abortError,
    );

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={vi.fn()} />
      </Provider>,
    );

    await waitForResultCheck();
    fireEvent.click(getSubmitButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Request timed out or was cancelled. Please check backend sync and retry.",
    );
  });

  test("should display active period warning banner when modal is opened while period is active", () => {
    const store = createTestStore({
      isPeriodActive: true,
      periodNumber: 3,
    });

    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={vi.fn()} />
      </Provider>,
    );

    expect(screen.getByRole("note")).toHaveTextContent(
      "Period 3 is currently active. Finalizing will automatically end the active period and close player lineups.",
    );
  });

  test("should call onClose callback when Cancel button is clicked", () => {
    const store = createTestStore();
    render(
      <Provider store={store}>
        <MatchResultModal isOpen={true} onClose={mockOnClose} />
      </Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });
  describe("review video of the report", () => {
    const LOCAL_MATCH = {
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
      tournamentId: "tour-1",
    };
    const SCORES = { homeScore: 7, guestScore: 5 };

    test.each([
      {
        name: "the server",
        local: { reviewVideoUrl: "https://local.example.com/v" },
        server: { reviewVideoUrl: "https://server.example.com/v" },
        expected: "https://server.example.com/v",
      },
      {
        name: "the server that has recorded the result",
        local: {},
        server: { ...SCORES, reviewVideoUrl: "https://server.example.com/v" },
        expected: "https://server.example.com/v",
      },
      {
        name: "the local match if the server has none",
        local: { reviewVideoUrl: "https://local.example.com/v" },
        server: {},
        expected: "https://local.example.com/v",
      },
      {
        name: "the local match with a recorded result",
        local: { ...SCORES, reviewVideoUrl: "https://local.example.com/v" },
        server: {},
        expected: "https://local.example.com/v",
      },
      { name: "nobody", local: {}, server: {}, expected: "null" },
    ])(
      "should come from $name, although finalization removes the local match",
      async ({ local, server, expected }) => {
        vi.mocked(db.matches.get).mockResolvedValue({
          ...LOCAL_MATCH,
          ...local,
        } as unknown as Record<string, unknown>);
        vi.mocked(apiClient.get).mockResolvedValue({
          ...UNSCORED_SERVER_MATCH,
          ...server,
        });
        vi.mocked(
          matchFinalizationService.finalizeMatch,
        ).mockImplementationOnce(async () => {
          vi.mocked(db.matches.get).mockResolvedValue(undefined);
        });
        render(
          <Provider store={createTestStore()}>
            <MatchResultModal isOpen={true} onClose={mockOnClose} />
          </Provider>,
        );
        await waitForResultCheck();

        fireEvent.click(getSubmitButton());

        expect(
          await screen.findByText(`Video: ${expected}`),
        ).toBeInTheDocument();
      },
    );
  });

  describe("already recorded match result (read-only mode)", () => {
    const recordedMatch = {
      id: "test-match-123",
      homeTeamId: "home-team-id",
      guestTeamId: "guest-team-id",
      tournamentId: "tour-1",
      homeScore: 7,
      guestScore: 5,
      temperature: 24.5,
    };

    const RECORDED_NOTE =
      "Match result is already recorded. Finalizing will sync and normalize your tracked team's events without modifying the score.";

    test("should pre-fill the recorded scores and temperature and render score and temperature inputs as read-only", async () => {
      vi.mocked(db.matches.get).mockResolvedValue(
        recordedMatch as unknown as Record<string, unknown>,
      );

      const store = createTestStore({ homeScore: 0, guestScore: 0 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      expect(await screen.findByRole("note")).toHaveTextContent(RECORDED_NOTE);

      const [homeInput, guestInput, temperatureInput] =
        screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("7");
      expect(guestInput).toHaveValue("5");
      expect(temperatureInput).toHaveValue("24.5");
      expect(homeInput).toBeDisabled();
      expect(guestInput).toBeDisabled();
      expect(temperatureInput).toBeDisabled();

      for (const stepper of screen.getAllByRole("button", { name: /^[+-]$/ })) {
        expect(stepper).toBeDisabled();
      }
      expect(getSubmitButton()).not.toBeDisabled();
      expect(apiClient.get).not.toHaveBeenCalled();
    });

    test("should never overwrite the recorded score with event-based scores", async () => {
      vi.mocked(db.matches.get).mockResolvedValue(
        recordedMatch as unknown as Record<string, unknown>,
      );
      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi
            .fn()
            .mockResolvedValue([
              { id: "lineup-home-1", playerRosterId: "roster-home-1" },
            ]),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);
      vi.mocked(db.eventdefinitions.toArray).mockResolvedValue([
        { id: "def-goal", name: "Goal", isPositive: true, score: 1 },
      ] as unknown as Record<string, unknown>[]);
      vi.mocked(db.gameevents.where).mockReturnValue({
        anyOf: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal" },
            { matchLineupId: "lineup-home-1", eventDefinitionId: "def-goal" },
          ]),
        }),
      } as unknown as ReturnType<typeof db.gameevents.where>);

      const store = createTestStore({ homeScore: 0, guestScore: 0 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();

      const [homeInput, guestInput] = screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("7");
      expect(guestInput).toHaveValue("5");
      expect(db.matchlineups.where).not.toHaveBeenCalled();
      expect(db.gameevents.where).not.toHaveBeenCalled();
    });

    test("should leave the temperature empty when the recorded match has no finite temperature", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...recordedMatch,
        temperature: null,
      } as unknown as Record<string, unknown>);

      const store = createTestStore();
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();

      expect(screen.getAllByRole("textbox")[2]).toHaveValue("");
    });

    test("should finalize with skipResultUpdate when the match result is already recorded", async () => {
      vi.mocked(db.matches.get).mockResolvedValue(
        recordedMatch as unknown as Record<string, unknown>,
      );
      vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
        undefined,
      );

      const store = createTestStore({ homeScore: 1, guestScore: 1 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();
      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledWith({
          matchId: "test-match-123",
          activeTeamId: "home-team-id",
          homeScore: 7,
          guestScore: 5,
          temperature: 24.5,
          userId: "test-user-id",
          skipResultUpdate: true,
        });
      });
      expect(
        await screen.findByText("Team TTA Summary Report"),
      ).toBeInTheDocument();
    });

    test("should keep submission and inputs disabled until the recorded-result check settles", async () => {
      let resolveMatch: (value: unknown) => void = () => {};
      vi.mocked(db.matches.get).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMatch = resolve;
        }) as never,
      );

      const store = createTestStore();
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      const submitBtn = getSubmitButton();
      expect(submitBtn).toBeDisabled();
      for (const input of screen.getAllByRole("textbox")) {
        expect(input).toBeDisabled();
      }

      fireEvent.click(submitBtn);
      expect(matchFinalizationService.finalizeMatch).not.toHaveBeenCalled();

      resolveMatch(recordedMatch);

      await waitForResultCheck();
      expect(screen.getByRole("note")).toHaveTextContent(RECORDED_NOTE);
    });

    test("should keep editable mode and pre-fill a stored temperature when the result is not recorded", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...recordedMatch,
        homeScore: null,
        guestScore: null,
        temperature: 19,
      } as unknown as Record<string, unknown>);
      vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
        undefined,
      );

      const store = createTestStore({ homeScore: 3, guestScore: 2 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();

      const [homeInput, guestInput, temperatureInput] =
        screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("3");
      expect(guestInput).toHaveValue("2");
      expect(temperatureInput).toHaveValue("19");
      expect(homeInput).not.toBeDisabled();
      expect(temperatureInput).not.toBeDisabled();
      expect(screen.queryByRole("note")).toBeNull();

      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledWith(
          expect.objectContaining({
            homeScore: 3,
            guestScore: 2,
            temperature: 19,
            skipResultUpdate: false,
          }),
        );
      });
    });

    test("should use and cache a result already recorded on the server when the local draft has no scores", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...recordedMatch,
        homeScore: null,
        guestScore: null,
        temperature: null,
      } as unknown as Record<string, unknown>);
      vi.mocked(apiClient.get).mockResolvedValue(recordedMatch);
      vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
        undefined,
      );

      const store = createTestStore({ homeScore: 1, guestScore: 1 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      expect(await screen.findByRole("note")).toHaveTextContent(RECORDED_NOTE);
      expect(apiClient.get).toHaveBeenCalledWith("/Matches/test-match-123");
      expect(db.matches.update).toHaveBeenCalledWith("test-match-123", {
        homeScore: 7,
        guestScore: 5,
        temperature: 24.5,
        reviewVideoUrl: null,
        isLocalDraft: true,
      });

      const [homeInput, guestInput, temperatureInput] =
        screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("7");
      expect(guestInput).toHaveValue("5");
      expect(temperatureInput).toHaveValue("24.5");
      expect(homeInput).toBeDisabled();

      await waitForResultCheck();
      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledWith(
          expect.objectContaining({
            homeScore: 7,
            guestScore: 5,
            temperature: 24.5,
            skipResultUpdate: true,
          }),
        );
      });
    });

    test("should submit a recorded scientific-notation temperature as stored without validating it", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...recordedMatch,
        temperature: 0.0000001,
      } as unknown as Record<string, unknown>);
      vi.mocked(matchFinalizationService.finalizeMatch).mockResolvedValueOnce(
        undefined,
      );

      const store = createTestStore();
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();

      expect(screen.getAllByRole("textbox")[2]).toHaveValue("1e-7");
      expect(
        screen.queryByText("Enter a valid numeric temperature value."),
      ).toBeNull();

      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledWith(
          expect.objectContaining({
            homeScore: 7,
            guestScore: 5,
            temperature: 0.0000001,
            skipResultUpdate: true,
          }),
        );
      });
    });
  });

  describe("result status lookup failures", () => {
    const LOOKUP_ERROR =
      "Unable to verify current match result status. Please check your connection and try again.";

    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      consoleErrorSpy.mockRestore();
    });

    test.each([
      {
        failingLookup: "the local draft read",
        failLookup: () =>
          vi
            .mocked(db.matches.get)
            .mockRejectedValueOnce(new Error("IndexedDB unavailable")),
      },
      {
        failingLookup: "the server match request",
        failLookup: () =>
          vi
            .mocked(apiClient.get)
            .mockRejectedValueOnce(new Error("Network error")),
      },
      {
        failingLookup: "an empty server match response",
        failLookup: () => vi.mocked(apiClient.get).mockResolvedValueOnce({}),
      },
    ])(
      "should block submission when $failingLookup fails and recover on Retry",
      async ({ failLookup }) => {
        failLookup();

        const store = createTestStore({ homeScore: 4, guestScore: 6 });
        render(
          <Provider store={store}>
            <MatchResultModal isOpen={true} onClose={mockOnClose} />
          </Provider>,
        );

        expect(await screen.findByRole("alert")).toHaveTextContent(
          LOOKUP_ERROR,
        );
        expect(getSubmitButton()).toBeDisabled();
        for (const input of screen.getAllByRole("textbox")) {
          expect(input).toBeDisabled();
        }

        fireEvent.click(getSubmitButton());
        expect(matchFinalizationService.finalizeMatch).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "Retry" }));

        await waitForResultCheck();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

        const [homeInput, guestInput] = screen.getAllByRole("textbox");
        expect(homeInput).toHaveValue("4");
        expect(guestInput).toHaveValue("6");
        expect(homeInput).not.toBeDisabled();
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          "Failed to verify the current match result status:",
          expect.any(Error),
        );
      },
    );

    test("should keep the editable Redux fallback when event queries fail after the result is confirmed absent", async () => {
      vi.mocked(db.matchlineups.where).mockImplementationOnce(() => {
        throw new Error("IndexedDB events unavailable");
      });

      const store = createTestStore({ homeScore: 3, guestScore: 9 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();

      const [homeInput, guestInput] = screen.getAllByRole("textbox");
      await waitFor(() => {
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          "Failed to calculate initial match scores from events:",
          expect.any(Error),
        );
      });
      expect(homeInput).toHaveValue("3");
      expect(guestInput).toHaveValue("9");
      expect(homeInput).not.toBeDisabled();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("partial finalization failure", () => {
    test("should switch to recorded mode after the result was saved but normalization failed, so the retry skips PUT /result", async () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.mocked(matchFinalizationService.finalizeMatch)
        .mockImplementationOnce(async () => {
          // The service mirrors the saved result into the local draft before
          // normalization fails.
          vi.mocked(db.matches.get).mockResolvedValue({
            ...UNSCORED_SERVER_MATCH,
            homeScore: 6,
            guestScore: 4,
            temperature: 21,
          } as unknown as Record<string, unknown>);
          throw new Error("API Error 409: Conflict");
        })
        .mockResolvedValueOnce(undefined);

      const store = createTestStore({ homeScore: 6, guestScore: 4 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();
      fireEvent.change(screen.getAllByRole("textbox")[2], {
        target: { value: "21" },
      });
      fireEvent.click(getSubmitButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "API Error 409: Conflict",
      );
      expect(await screen.findByRole("note")).toHaveTextContent(
        "Match result is already recorded.",
      );
      expect(matchFinalizationService.finalizeMatch).toHaveBeenLastCalledWith(
        expect.objectContaining({ skipResultUpdate: false }),
      );

      const [homeInput, guestInput, temperatureInput] =
        screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("6");
      expect(guestInput).toHaveValue("4");
      expect(temperatureInput).toHaveValue("21");
      expect(homeInput).toBeDisabled();

      await waitForResultCheck();
      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledTimes(2);
      });
      expect(matchFinalizationService.finalizeMatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          homeScore: 6,
          guestScore: 4,
          temperature: 21,
          skipResultUpdate: true,
        }),
      );
      consoleErrorSpy.mockRestore();
    });

    test("should recheck the server after a failed finalization when the local draft has no result, and skip PUT /result on retry", async () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.mocked(matchFinalizationService.finalizeMatch)
        .mockImplementationOnce(async () => {
          // `PUT /result` succeeded but mirroring it locally failed, so only
          // the server knows the result when normalization fails.
          vi.mocked(apiClient.get).mockResolvedValue({
            ...UNSCORED_SERVER_MATCH,
            homeScore: 6,
            guestScore: 4,
            temperature: 21,
          });
          throw new Error("API Error 409: Conflict");
        })
        .mockResolvedValueOnce(undefined);

      const store = createTestStore({ homeScore: 6, guestScore: 4 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();
      fireEvent.change(screen.getAllByRole("textbox")[2], {
        target: { value: "21" },
      });
      fireEvent.click(getSubmitButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "API Error 409: Conflict",
      );
      expect(await screen.findByRole("note")).toHaveTextContent(
        "Match result is already recorded.",
      );
      expect(apiClient.get).toHaveBeenCalledTimes(2);
      expect(apiClient.get).toHaveBeenLastCalledWith("/Matches/test-match-123");
      expect(db.matches.update).toHaveBeenCalledWith("test-match-123", {
        homeScore: 6,
        guestScore: 4,
        temperature: 21,
        reviewVideoUrl: null,
        isLocalDraft: true,
      });

      const [homeInput, guestInput, temperatureInput] =
        screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("6");
      expect(guestInput).toHaveValue("4");
      expect(temperatureInput).toHaveValue("21");
      expect(homeInput).toBeDisabled();

      await waitForResultCheck();
      fireEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledTimes(2);
      });
      expect(matchFinalizationService.finalizeMatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          homeScore: 6,
          guestScore: 4,
          temperature: 21,
          skipResultUpdate: true,
        }),
      );
      consoleErrorSpy.mockRestore();
    });

    test("should block submission when the post-failure server recheck fails, and recover on Retry", async () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.mocked(matchFinalizationService.finalizeMatch).mockImplementationOnce(
        async () => {
          vi.mocked(apiClient.get).mockRejectedValueOnce(
            new Error("Network error"),
          );
          throw new Error("API Error 503: Service Unavailable");
        },
      );

      const store = createTestStore({ homeScore: 8, guestScore: 5 });
      render(
        <Provider store={store}>
          <MatchResultModal isOpen={true} onClose={mockOnClose} />
        </Provider>,
      );

      await waitForResultCheck();
      fireEvent.change(screen.getAllByRole("textbox")[0], {
        target: { value: "10" },
      });
      fireEvent.click(getSubmitButton());

      expect(
        await screen.findByText(
          "Unable to verify current match result status. Please check your connection and try again.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText("API Error 503: Service Unavailable"),
      ).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();
      for (const input of screen.getAllByRole("textbox")) {
        expect(input).toBeDisabled();
      }

      fireEvent.click(getSubmitButton());
      expect(matchFinalizationService.finalizeMatch).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await waitForResultCheck();
      expect(
        screen.queryByText(
          "Unable to verify current match result status. Please check your connection and try again.",
        ),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(screen.queryByRole("note")).toBeNull();

      const [homeInput, guestInput] = screen.getAllByRole("textbox");
      expect(homeInput).toHaveValue("10");
      expect(guestInput).toHaveValue("5");
      expect(homeInput).not.toBeDisabled();
      consoleErrorSpy.mockRestore();
    });
  });
});
