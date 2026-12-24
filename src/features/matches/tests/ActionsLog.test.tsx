import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { ActionsLog } from "../components/ActionsLog";
import matchReducer, {
  type ActionEntry,
  setPeriodStatePayload,
} from "../store/matchSlice";
import * as eventService from "../../../db/eventService";
import { db } from "../../../db/ttaDatabase";

const mockEventDefinitionsToArray = vi.fn();

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    matches: {
      get: vi.fn(),
    },
    tournaments: {
      get: vi.fn(),
    },
    gameevents: {
      get: vi.fn(),
      where: vi.fn().mockReturnValue({
        anyOf: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: "action-synced", isSynced: 1 },
            { id: "action-1", isSynced: 0 },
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
          "lineup-1": { id: "lineup-1", number: 5, matchId: "test-match" },
          "lineup-2": { id: "lineup-2", number: 3, matchId: "test-match" },
        };
        return Promise.resolve(lineups[id]);
      }),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: "lineup-1", number: 5, matchId: "test-match" },
            { id: "lineup-2", number: 3, matchId: "test-match" },
          ]),
        }),
      }),
    },
    eventdefinitions: {
      where: vi.fn().mockReturnValue({
        anyOf: vi.fn().mockReturnValue({
          toArray: (...args: unknown[]) => mockEventDefinitionsToArray(...args),
        }),
      }),
    },
  },
}));

vi.mock("../../../db/eventService", () => ({
  updateGameEventTx: vi.fn(),
  deleteGameEventTx: vi.fn(),
}));

const createStoreWithActions = (actions: ActionEntry[]) => {
  return configureStore({
    reducer: { match: matchReducer },
    preloadedState: {
      match: {
        activeMatchId: "test-match",
        activeTeamId: "test-team",
        periodNumber: 1,
        homeScore: 0,
        guestScore: 0,
        isPeriodActive: true,
        isInsideStoppage: false,
        stoppageStartedAt: null,
        isPeriodEnded: false,
        globalSequenceNumber: 2,
        recentActions: actions,
        hydrationVersion: 0,
      },
    },
  });
};

describe("ActionsLog Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEventDefinitionsToArray.mockResolvedValue([
      { id: "def-1", name: "Goal", isPositive: true, score: 1 },
      { id: "def-2", name: "Turnover", isPositive: false, score: 0 },
    ]);
    vi.mocked(db.matches.get).mockResolvedValue({
      id: "test-match",
      tournamentId: "tour-1",
    } as never);
    vi.mocked(db.tournaments.get).mockResolvedValue({
      id: "tour-1",
      sportId: "s1",
    } as never);
    vi.mocked(
      db.gameevents.get as unknown as (id: string) => Promise<unknown>,
    ).mockImplementation((id: string) =>
      Promise.resolve({
        id,
        matchLineupId:
          id === "action-fail" || id === "action-2" ? "lineup-2" : "lineup-1",
        eventDefinitionId: "def-1",
        periodNumber: 1,
        eventTimestamp: new Date().toISOString(),
        isLeadToGoal: false,
        createdAt: new Date().toISOString(),
        sequenceNumber: 1,
        isSynced: 0,
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders empty actions log message when no actions exist", () => {
    const store = createStoreWithActions([]);
    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    expect(
      screen.getByRole("heading", { name: "Period 1 Actions (0)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No actions recorded in this period."),
    ).toBeInTheDocument();
  });

  it("renders recent actions with correct formatting and conditional colors", () => {
    const store = createStoreWithActions([
      {
        id: "action-1",
        playerNumber: 5,
        actionName: "Goal",
        isPositive: true,
        timestamp: new Date("2026-07-20T12:00:00Z").toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-1",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
      {
        id: "action-2",
        playerNumber: 3,
        actionName: "Turnover",
        isPositive: false,
        timestamp: new Date("2026-07-20T12:01:00Z").toISOString(),
        matchLineupId: "lineup-2",
        eventDefinitionId: "def-2",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    expect(
      screen.getByRole("heading", { name: "Period 1 Actions (2)" }),
    ).toBeInTheDocument();

    const positiveAction = screen.getByText("#5 Goal");
    expect(positiveAction).toBeInTheDocument();
    expect(positiveAction).toHaveClass("text-emerald-400");

    const negativeAction = screen.getByText("#3 Turnover");
    expect(negativeAction).toBeInTheDocument();
    expect(negativeAction).toHaveClass("text-rose-400");
  });

  it("renders a compact Team badge only on team-level actions", async () => {
    mockEventDefinitionsToArray.mockResolvedValue([
      { id: "def-timeout", name: "Timeout", score: 0, isTeamEvent: true },
      { id: "def-steal", name: "Steal", score: 0, isTeamEvent: false },
      { id: "def-legacy", name: "Block", score: 0 },
    ]);
    const buildAction = (
      id: string,
      actionName: string,
      eventDefinitionId: string,
    ): ActionEntry => ({
      id,
      playerNumber: 1,
      actionName,
      isPositive: true,
      timestamp: new Date("2026-07-20T12:00:00Z").toISOString(),
      matchLineupId: "lineup-1",
      eventDefinitionId,
      isLeadToGoal: false,
      isSynced: 0,
      periodNumber: 1,
    });
    const store = createStoreWithActions([
      buildAction("action-timeout", "Timeout", "def-timeout"),
      buildAction("action-steal", "Steal", "def-steal"),
      buildAction("action-block", "Block", "def-legacy"),
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const badge = await screen.findByText("Team");
    expect(badge.parentElement).toHaveTextContent("#1 Timeout");
    expect(screen.getAllByText("Team")).toHaveLength(1);
  });

  it("allows toggling Goal Lead checkbox for unsynced non-goal actions", async () => {
    vi.mocked(eventService.updateGameEventTx).mockResolvedValue({
      id: "action-2",
      matchLineupId: "lineup-2",
      eventDefinitionId: "def-2",
      periodNumber: 1,
      eventTimestamp: "",
      isLeadToGoal: true,
      createdAt: "",
      sequenceNumber: 1,
      isSynced: 0,
    });

    const store = createStoreWithActions([
      {
        id: "action-2",
        playerNumber: 2,
        actionName: "Pass",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-2",
        eventDefinitionId: "def-2",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = await screen.findByRole("checkbox", {
      name: /Toggle leads to goal for action #2 Pass/i,
    });

    await waitFor(() => {
      expect(checkbox).not.toBeDisabled();
    });

    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(eventService.updateGameEventTx).toHaveBeenCalledWith({
        eventId: "action-2",
        matchLineupId: "lineup-2",
        eventDefinitionId: "def-2",
        expectedSportId: "s1",
        isLeadToGoal: true,
        locationX: undefined,
        locationY: undefined,
        userId: undefined,
      });
    });
  });

  it("disables Leads to Goal checkbox while score lookup is pending and enables it once zero score resolves", async () => {
    let resolveDefs!: (value: unknown) => void;
    mockEventDefinitionsToArray.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDefs = resolve;
      }),
    );

    const store = createStoreWithActions([
      {
        id: "action-pending",
        playerNumber: 7,
        actionName: "Pass",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-2",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /Toggle leads to goal for action #7 Pass/i,
    });
    expect(checkbox).toBeDisabled();

    await act(async () => {
      resolveDefs([{ id: "def-2", name: "Pass", isPositive: true, score: 0 }]);
    });

    await waitFor(() => {
      expect(checkbox).not.toBeDisabled();
    });
  });

  it("keeps Leads to Goal checkbox disabled when score lookup fails or definition is missing", async () => {
    mockEventDefinitionsToArray.mockRejectedValueOnce(
      new Error("IndexedDB lookup failed"),
    );

    const store = createStoreWithActions([
      {
        id: "action-lookup-err",
        playerNumber: 8,
        actionName: "Shot",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-missing",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /Toggle leads to goal for action #8 Shot/i,
    });

    await waitFor(() => {
      expect(mockEventDefinitionsToArray).toHaveBeenCalled();
    });

    expect(checkbox).toBeDisabled();
    fireEvent.click(checkbox);
    expect(eventService.updateGameEventTx).not.toHaveBeenCalled();
  });

  it("disables Leads to Goal checkbox for custom scoring actions once positive score resolves", async () => {
    let resolveDefs!: (value: unknown) => void;
    mockEventDefinitionsToArray.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDefs = resolve;
      }),
    );

    const store = createStoreWithActions([
      {
        id: "action-custom-score",
        playerNumber: 5,
        actionName: "Three Pointer",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-custom-3pt",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /Toggle leads to goal for action #5 Three Pointer/i,
    });
    expect(checkbox).toBeDisabled();

    await act(async () => {
      resolveDefs([
        {
          id: "def-custom-3pt",
          name: "Three Pointer",
          isPositive: true,
          score: 3,
        },
      ]);
    });

    await waitFor(() => {
      expect(checkbox.closest("label")).toHaveAttribute(
        "title",
        "Scoring action cannot lead to goal",
      );
    });
    expect(checkbox).toBeDisabled();
  });

  it("enables Leads to Goal checkbox for zero-score Goal action once score resolves to 0", async () => {
    let resolveDefs!: (value: unknown) => void;
    mockEventDefinitionsToArray.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDefs = resolve;
      }),
    );

    const store = createStoreWithActions([
      {
        id: "action-zero-goal",
        playerNumber: 9,
        actionName: "Goal",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-zero-goal",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /Toggle leads to goal for action #9 Goal/i,
    });
    expect(checkbox).toBeDisabled();

    await act(async () => {
      resolveDefs([
        { id: "def-zero-goal", name: "Goal", isPositive: true, score: 0 },
      ]);
    });

    await waitFor(() => {
      expect(checkbox).not.toBeDisabled();
    });
    expect(checkbox.closest("label")).toHaveAttribute(
      "title",
      "Toggle Leads to Goal",
    );
  });

  it("renders lock icon 🔒 and shows inline error messages when Dexie reports event as synced (isSynced === 1 in DB while Redux is 0)", async () => {
    const store = createStoreWithActions([
      {
        id: "action-synced",
        playerNumber: 5,
        actionName: "Goal",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-1",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    expect(await screen.findByText("🔒")).toBeInTheDocument();

    const editBtn = screen.getByTitle("Cannot edit synced event");
    fireEvent.click(editBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Cannot edit a synchronized event.",
    );
    expect(screen.queryByText("Edit Action")).not.toBeInTheDocument();

    const deleteBtn = screen.getByTitle("Cannot delete synced event");
    fireEvent.click(deleteBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Cannot delete a synchronized event.",
    );
    expect(screen.queryByText("Delete Action")).not.toBeInTheDocument();
  });

  it("opens custom delete confirmation modal and calls deleteGameEventTx upon confirmation for unsynced events", async () => {
    vi.mocked(eventService.deleteGameEventTx).mockResolvedValue(undefined);

    const store = createStoreWithActions([
      {
        id: "action-del",
        playerNumber: 5,
        actionName: "Turnover",
        isPositive: false,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-2",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    fireEvent.click(screen.getByTitle("Delete Action"));

    expect(
      screen.getByText(
        "Are you sure you want to delete this action? (#5 Turnover)",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByText(
        "Are you sure you want to delete this action? (#5 Turnover)",
      ),
    ).not.toBeInTheDocument();
    expect(eventService.deleteGameEventTx).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTitle("Delete Action"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(eventService.deleteGameEventTx).toHaveBeenCalledWith("action-del");
    });
  });

  it("automatically clears inline error message after 2 seconds", async () => {
    vi.useFakeTimers();

    const store = createStoreWithActions([
      {
        id: "action-synced",
        playerNumber: 5,
        actionName: "Goal",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-1",
        isLeadToGoal: false,
        isSynced: 1,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const editBtn = screen.getByTitle("Cannot edit synced event");
    fireEvent.click(editBtn);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Cannot edit a synchronized event.",
    );

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("handles errors thrown during updateGameEvent and deleteGameEvent", async () => {
    vi.mocked(eventService.updateGameEventTx).mockRejectedValueOnce(
      new Error("Failed to update event"),
    );
    vi.mocked(eventService.deleteGameEventTx).mockRejectedValueOnce(
      new Error("Failed to delete event"),
    );

    const store = createStoreWithActions([
      {
        id: "action-fail",
        playerNumber: 3,
        actionName: "Turnover",
        isPositive: false,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-2",
        eventDefinitionId: "def-2",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const checkbox = screen.getByRole("checkbox");
    await waitFor(() => {
      expect(checkbox).not.toBeDisabled();
    });
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update event",
      );
    });

    fireEvent.click(screen.getByTitle("Delete Action"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to delete event",
      );
    });
  });

  it("opens edit modal for unsynced event and closes it", async () => {
    const store = createStoreWithActions([
      {
        id: "action-edit",
        playerNumber: 5,
        actionName: "Goal",
        isPositive: true,
        timestamp: new Date().toISOString(),
        matchLineupId: "lineup-1",
        eventDefinitionId: "def-1",
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      },
    ]);

    render(
      <Provider store={store}>
        <ActionsLog />
      </Provider>,
    );

    const editBtn = screen.getByTitle("Edit Action");
    fireEvent.click(editBtn);

    expect(screen.getByText("Edit Action")).toBeInTheDocument();

    const closeBtn = screen.getByText("✕");
    fireEvent.click(closeBtn);

    expect(screen.queryByText("Edit Action")).not.toBeInTheDocument();
  });

  describe("full period log", () => {
    const makeAction = (
      id: string,
      overrides: Partial<ActionEntry> = {},
    ): ActionEntry => ({
      id,
      playerNumber: 5,
      actionName: `Move ${id}`,
      isPositive: true,
      timestamp: new Date("2026-07-20T12:00:00Z").toISOString(),
      matchLineupId: "lineup-1",
      eventDefinitionId: "def-2",
      isLeadToGoal: false,
      isSynced: 0,
      periodNumber: 1,
      ...overrides,
    });

    const makePeriodActions = (
      count: number,
      periodNumber: number,
      prefix: string,
    ): ActionEntry[] =>
      Array.from({ length: count }, (_, i) =>
        makeAction(`${prefix}-${count - i}`, { periodNumber }),
      );

    const renderLog = (actions: ActionEntry[]) => {
      const store = createStoreWithActions(actions);
      render(
        <Provider store={store}>
          <ActionsLog />
        </Provider>,
      );
      return store;
    };

    it("renders every action of the period when there are more than 10", () => {
      renderLog(makePeriodActions(25, 1, "p1"));

      expect(
        screen.getByRole("heading", { name: "Period 1 Actions (25)" }),
      ).toBeInTheDocument();
      expect(screen.getAllByTitle("Edit Action")).toHaveLength(25);
      expect(screen.getByText("#5 Move p1-1")).toBeInTheDocument();
      expect(screen.getByText("#5 Move p1-25")).toBeInTheDocument();
    });

    it("keeps newest-first order within the scrollable period container", () => {
      renderLog(makePeriodActions(12, 1, "p1"));

      const region = screen.getByRole("region", { name: "Period 1 actions" });
      expect(region).toHaveClass("overflow-y-auto");

      const names = screen
        .getAllByText(/^#5 Move p1-/)
        .map((el) => el.textContent);
      expect(names[0]).toBe("#5 Move p1-12");
      expect(names[11]).toBe("#5 Move p1-1");
    });

    it("shows only actions of the selected period and follows period switching", async () => {
      const store = renderLog([
        ...makePeriodActions(12, 2, "p2"),
        ...makePeriodActions(3, 1, "p1"),
      ]);

      expect(
        screen.getByRole("heading", { name: "Period 1 Actions (3)" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("#5 Move p2-1")).not.toBeInTheDocument();

      act(() => {
        store.dispatch(
          setPeriodStatePayload({
            isPeriodActive: false,
            isInsideStoppage: false,
            isPeriodEnded: true,
            periodNumber: 2,
          }),
        );
      });

      expect(
        await screen.findByRole("heading", { name: "Period 2 Actions (12)" }),
      ).toBeInTheDocument();
      expect(screen.getByText("#5 Move p2-12")).toBeInTheDocument();
      expect(screen.queryByText("#5 Move p1-1")).not.toBeInTheDocument();
    });

    it("keeps an action synced in Dexie locked immediately after switching to its period", async () => {
      const whereMock = vi.mocked(db.gameevents.where);
      const originalWhere = whereMock.getMockImplementation();
      const rows = [
        { id: "p2-synced", isSynced: 1 },
        { id: "p1-1", isSynced: 0 },
      ];
      const toArray = vi.fn();
      // Like Dexie, only return rows whose id was requested.
      whereMock.mockReturnValue({
        anyOf: (ids: string[]) => ({
          toArray: toArray.mockResolvedValue(
            rows.filter((row) => ids.includes(row.id)),
          ),
        }),
      } as unknown as ReturnType<typeof db.gameevents.where>);

      try {
        // The Redux entry is stale (isSynced: 0); only Dexie knows it is synced.
        const store = renderLog([
          makeAction("p2-synced", { periodNumber: 2, isSynced: 0 }),
          makeAction("p1-1", { periodNumber: 1 }),
        ]);

        await waitFor(() => expect(toArray).toHaveBeenCalled());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        act(() => {
          store.dispatch(
            setPeriodStatePayload({
              isPeriodActive: false,
              isInsideStoppage: false,
              isPeriodEnded: true,
              periodNumber: 2,
            }),
          );
        });

        // Assert synchronously: no unlocked render window before a new lookup resolves.
        expect(
          screen.getByTitle("Synchronized event (locked)"),
        ).toBeInTheDocument();
        expect(screen.queryByTitle("Edit Action")).not.toBeInTheDocument();
      } finally {
        whereMock.mockImplementation(originalWhere!);
      }
    });

    it("shows an empty message for a period without actions", () => {
      renderLog(makePeriodActions(3, 2, "p2"));

      expect(
        screen.getByRole("heading", { name: "Period 1 Actions (0)" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText("No actions recorded in this period."),
      ).toBeInTheDocument();
    });

    it("allows editing and deleting an old unsynced action beyond the latest 10", async () => {
      const store = renderLog(makePeriodActions(15, 1, "p1"));

      fireEvent.click(
        screen.getByRole("button", { name: "Edit action #5 Move p1-1" }),
      );
      expect(await screen.findByText("Edit Action")).toBeInTheDocument();
      fireEvent.click(screen.getByText("✕"));

      fireEvent.click(
        screen.getByRole("button", { name: "Delete action #5 Move p1-1" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));

      await waitFor(() => {
        expect(eventService.deleteGameEventTx).toHaveBeenCalledWith("p1-1");
      });
      await waitFor(() => {
        expect(
          screen.getByRole("heading", { name: "Period 1 Actions (14)" }),
        ).toBeInTheDocument();
      });
      expect(store.getState().match.recentActions).toHaveLength(14);
      expect(
        store.getState().match.recentActions.some((a) => a.id === "p1-1"),
      ).toBe(false);
    });

    it("locks synced actions while leaving unsynced ones editable in the same period", () => {
      renderLog([
        ...makePeriodActions(12, 1, "p1"),
        makeAction("old-synced", { isSynced: 1 }),
      ]);

      expect(screen.getAllByTitle("Synchronized event (locked)")).toHaveLength(
        1,
      );
      expect(screen.getAllByTitle("Edit Action")).toHaveLength(12);
      expect(screen.getAllByTitle("Delete Action")).toHaveLength(12);

      fireEvent.click(
        screen.getByRole("button", { name: "Edit action #5 Move old-synced" }),
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Cannot edit a synchronized event.",
      );
      expect(screen.queryByText("Edit Action")).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", {
          name: "Delete action #5 Move old-synced",
        }),
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Cannot delete a synchronized event.",
      );
      expect(eventService.deleteGameEventTx).not.toHaveBeenCalled();
    });
  });
});
