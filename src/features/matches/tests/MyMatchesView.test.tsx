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
import { MyMatchesView } from "../components/MyMatchesView";
import navigationReducer from "../../../store/slices/navigationSlice";
import { userMatchService } from "../../../services/userMatchService";
import { db } from "../../../db/ttaDatabase";

vi.mock("../../../services/userMatchService", () => ({
  userMatchService: {
    getCatchedMatches: vi.fn(),
    uncatchMatch: vi.fn(),
    addUserToTrackedMatch: vi.fn(),
  },
}));

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    transaction: vi.fn(),
    matches: {
      bulkPut: vi.fn().mockResolvedValue([]),
      bulkGet: vi.fn().mockResolvedValue([]),
      get: vi.fn(),
      update: vi.fn().mockResolvedValue(1),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    tournaments: {
      get: vi.fn(),
    },
    sportconfigurations: {
      get: vi.fn(),
    },
  },
}));

vi.mock("../components/MatchReportModal", () => ({
  MatchReportModal: ({
    isOpen,
    teamId,
    guestTeamId,
    playground,
    shotMap,
    reviewVideoUrl,
  }: {
    isOpen: boolean;
    teamId?: string;
    guestTeamId?: string;
    playground?: string | null;
    shotMap?: string | null;
    reviewVideoUrl?: string | null;
  }) =>
    isOpen ? (
      <div data-testid="report-modal">
        Mock Report Modal (team: {teamId}, guest: {guestTeamId})
        {playground && <span>Playground: {playground}</span>}
        {shotMap && <span>ShotMap: {shotMap}</span>}
        <span>Video: {String(reviewVideoUrl)}</span>
      </div>
    ) : null,
}));

const createTestStore = () => {
  return configureStore({
    reducer: {
      navigation: navigationReducer,
    },
  });
};

describe("MyMatchesView Component", () => {
  const mockMatches = [
    {
      id: "match-101",
      tournamentId: "tourn-1",
      tournamentName: "Training Cup",
      homeTeamId: "home-team-1",
      homeTeamName: "Dolphins",
      guestTeamId: "guest-team-2",
      guestTeamName: "Sharks",
      scheduledAt: "2026-08-25T15:00:00.000Z",
      matchNumber: "1",
      venue: "Pool 1",
      temperature: 25,
      homeScore: 8,
      guestScore: 6,
      createdAt: "2026-08-25T14:00:00.000Z",
      trackedTeamId: "guest-team-2",
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.transaction)
      .mockReset()
      .mockImplementation((async (
        _mode: string,
        _tables: unknown,
        callback: () => Promise<void>,
      ) => {
        await callback();
      }) as unknown as typeof db.transaction);
    vi.mocked(db.matches.bulkPut).mockResolvedValue([] as never);
    vi.mocked(db.matches.bulkGet).mockResolvedValue([] as never);
    vi.mocked(db.matches.delete).mockResolvedValue(undefined as never);
    vi.mocked(db.matches.update).mockResolvedValue(1 as never);
    vi.mocked(db.matches.get).mockResolvedValue(undefined as never);
  });

  it("should fetch, render catched matches list, and sync to IndexedDB for finalized matches inside a transaction", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(screen.getByText("Loading tracked matches...")).toBeDefined();

    expect(await screen.findByText("Dolphins")).toBeDefined();
    expect(screen.getByText("Sharks")).toBeDefined();
    expect(screen.getByText("8 : 6")).toBeDefined();

    await waitFor(() => {
      expect(db.transaction).toHaveBeenCalledWith(
        "rw",
        db.matches,
        expect.any(Function),
      );
      expect(db.matches.bulkPut).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: "match-101",
            homeScore: 8,
            guestScore: 6,
          }),
        ]),
      );
    });
  });

  it("should filter out unfinalized or invalid score matches and render only completed matches", async () => {
    const mixedMatches = [
      ...mockMatches,
      {
        id: "match-unfinalized-999",
        tournamentId: "tourn-1",
        tournamentName: "Training Cup",
        homeTeamId: "home-team-1",
        homeTeamName: "Falcons",
        guestTeamId: "guest-team-2",
        guestTeamName: "Eagles",
        scheduledAt: "2026-09-25T10:00:00.000Z",
        matchNumber: "2",
        venue: "Pool 2",
        temperature: 24,
        homeScore: null,
        guestScore: null,
        createdAt: "2026-09-25T09:00:00.000Z",
        trackedTeamId: "home-team-1",
      },
      {
        id: "match-invalid-score-888",
        tournamentId: "tourn-1",
        tournamentName: "Training Cup",
        homeTeamId: "home-team-1",
        homeTeamName: "Hawks",
        guestTeamId: "guest-team-2",
        guestTeamName: "Owls",
        scheduledAt: "2026-09-25T11:00:00.000Z",
        matchNumber: "3",
        venue: "Pool 3",
        temperature: 24,
        homeScore: Number.NaN,
        guestScore: "6" as unknown as number,
        createdAt: "2026-09-25T09:00:00.000Z",
        trackedTeamId: "home-team-1",
      },
    ];

    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mixedMatches as never,
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();
    expect(screen.queryByText("Falcons")).toBeNull();
    expect(screen.queryByText("Eagles")).toBeNull();
    expect(screen.queryByText("Hawks")).toBeNull();
    expect(screen.queryByText("Owls")).toBeNull();
  });

  it("should render empty state message when no tracked matches exist on successful fetch", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([]);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("No tracked matches found.")).toBeDefined();
    expect(
      screen.getByText(
        "Completed matches will automatically appear here once finalized.",
      ),
    ).toBeDefined();
  });

  it("should render error banner and hide empty list state when fetching catched matches fails", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockRejectedValueOnce(
      new Error("Failed to connect to backend"),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByText("Failed to connect to backend")).toBeDefined();
    expect(screen.queryByText("No tracked matches found.")).toBeNull();
  });

  it("should open report modal and pass SVGs fetched from IndexedDB configuration", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(db.tournaments.get).mockResolvedValueOnce({
      id: "tourn-1",
      configurationId: "config-100",
    } as never);
    vi.mocked(db.sportconfigurations.get).mockResolvedValueOnce({
      id: "config-100",
      playground: "<svg>Waterpolo Pool</svg>",
      shotMap: "<svg>Waterpolo Goal</svg>",
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /View Report/i }));

    const reportModal = await screen.findByTestId("report-modal");
    expect(reportModal).toBeDefined();
    expect(
      screen.getByText("Playground: <svg>Waterpolo Pool</svg>"),
    ).toBeDefined();
    expect(
      screen.getByText("ShotMap: <svg>Waterpolo Goal</svg>"),
    ).toBeDefined();
  });

  it.each([
    ["https://cdn.example.com/match.mp4", "https://cdn.example.com/match.mp4"],
    [null, "null"],
    [undefined, "null"],
  ])(
    "should pass the review video URL %s of the match to the report modal",
    async (reviewVideoUrl, expected) => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
        { ...mockMatches[0], reviewVideoUrl },
      ]);
      render(
        <Provider store={createTestStore()}>
          <MyMatchesView />
        </Provider>,
      );

      fireEvent.click(
        await screen.findByRole("button", { name: /View Report/i }),
      );

      expect(await screen.findByText(`Video: ${expected}`)).toBeInTheDocument();
    },
  );

  it("should untrack a single tracked team directly, delete it from Dexie, and update list", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.uncatchMatch).mockResolvedValueOnce(undefined);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

    await waitFor(() => {
      expect(userMatchService.uncatchMatch).toHaveBeenCalledWith(
        "match-101",
        "guest-team-2",
      );
      expect(db.matches.delete).toHaveBeenCalledWith("match-101");
      expect(screen.queryByText("Dolphins")).toBeNull();
    });
  });

  it("should handle untrack error gracefully when uncatchMatch fails", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.uncatchMatch).mockRejectedValueOnce(
      new Error("Delete failed"),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeDefined();
      expect(screen.getByText("Delete failed")).toBeDefined();
    });
  });

  it("should open share modal and submit target email using trackedTeamId", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.addUserToTrackedMatch).mockResolvedValueOnce(
      undefined,
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Share/i }));

    expect(screen.getByText("Share Match with User")).toBeDefined();

    const input = screen.getByPlaceholderText("user@example.com");
    fireEvent.change(input, { target: { value: "assistant@tta.com" } });

    fireEvent.click(screen.getByRole("button", { name: /Confirm Share/i }));

    await waitFor(() => {
      expect(userMatchService.addUserToTrackedMatch).toHaveBeenCalledWith(
        "match-101",
        "guest-team-2",
        "assistant@tta.com",
      );
    });
  });

  it("should handle share error gracefully when addUserToTrackedMatch fails", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.addUserToTrackedMatch).mockRejectedValueOnce(
      new Error("Share error"),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Share/i }));

    const input = screen.getByPlaceholderText("user@example.com");
    fireEvent.change(input, { target: { value: "assistant@tta.com" } });

    fireEvent.click(screen.getByRole("button", { name: /Confirm Share/i }));

    await waitFor(() => {
      expect(screen.getByText("Share error")).toBeDefined();
    });
  });

  it("should ignore a share that completes after the dialog was closed", async () => {
    let resolveShare: () => void = () => {};
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.addUserToTrackedMatch).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveShare = resolve;
      }),
    );

    render(
      <Provider store={createTestStore()}>
        <MyMatchesView />
      </Provider>,
    );
    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.change(screen.getByPlaceholderText("user@example.com"), {
      target: { value: "assistant@tta.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Share" }));
    expect(
      await screen.findByRole("button", { name: "Sharing..." }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    await act(async () => {
      resolveShare();
    });

    expect(setTimeoutSpy).not.toHaveBeenCalledWith(
      expect.any(Function),
      1500,
    );
    setTimeoutSpy.mockRestore();

    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(
      screen.getByRole("dialog", { name: "Share Match with User" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Confirm Share" })).toBeDefined();
    expect(screen.queryByText(/Match successfully shared/)).toBeNull();
  });

  it("should clear the previous untrack error banner when the untrack is retried", async () => {
    let resolveRetry: () => void = () => {};
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(userMatchService.uncatchMatch)
      .mockRejectedValueOnce(new Error("Delete failed"))
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveRetry = resolve;
        }),
      );

    render(
      <Provider store={createTestStore()}>
        <MyMatchesView />
      </Provider>,
    );
    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));
    expect(await screen.findByText("Delete failed")).toBeDefined();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Untrack" }),
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

    await waitFor(() => {
      expect(userMatchService.uncatchMatch).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText("Delete failed")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      resolveRetry();
    });

    await waitFor(() => {
      expect(screen.queryByText("Dolphins")).toBeNull();
    });
  });

  it("should support home team tracked context (isTrackedHome = true) and fallback invalid date formatting", async () => {
    const homeTrackedMatch = {
      ...mockMatches[0],
      trackedTeamId: "home-team-1",
      scheduledAt: "invalid-date-string",
    };

    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
      homeTrackedMatch,
    ]);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Invalid Date")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /View Report/i }));

    const reportModal = await screen.findByTestId("report-modal");
    expect(reportModal).toBeDefined();
    expect(reportModal).toHaveTextContent(
      "Mock Report Modal (team: home-team-1, guest: )",
    );
  });

  it("should navigate to Hub when clicking Back to Menu button", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([]);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Back to Menu/i }),
    );

    expect(store.getState().navigation.currentView).toBe("HUB");
  });

  it("should skip overwriting existing local unfinished drafts when caching API matches", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    // Mock existing local match in IndexedDB as an unfinished draft (scores null or undefined)
    vi.mocked(db.matches.bulkGet).mockResolvedValueOnce([
      {
        id: "match-101",
        tournamentId: "tourn-1",
        homeTeamId: "home-team-1",
        guestTeamId: "guest-team-2",
        scheduledAt: "2026-08-25T15:00:00.000Z",
        homeScore: undefined,
        guestScore: null,
      },
    ] as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    await waitFor(() => {
      expect(db.matches.bulkGet).toHaveBeenCalledWith(["match-101"]);
      // bulkPut should NOT be called since the record is an unfinished local draft
      expect(db.matches.bulkPut).not.toHaveBeenCalled();
    });
  });

  it("should execute bulkGet, filter, and bulkPut strictly inside the Dexie transaction callback", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    let isInsideTransaction = false;
    let bulkGetCalledInsideCallback = false;
    let bulkPutCalledInsideCallback = false;
    const executionOrder: string[] = [];

    vi.mocked(db.transaction).mockImplementationOnce((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      isInsideTransaction = true;
      executionOrder.push("transaction-start");
      try {
        await callback();
        executionOrder.push("transaction-end");
      } finally {
        isInsideTransaction = false;
      }
    }) as unknown as typeof db.transaction);

    vi.mocked(db.matches.bulkGet).mockImplementation((async () => {
      if (isInsideTransaction) {
        bulkGetCalledInsideCallback = true;
        executionOrder.push("bulkGet");
      }
      return [];
    }) as unknown as typeof db.matches.bulkGet);

    vi.mocked(db.matches.bulkPut).mockImplementation((async () => {
      if (isInsideTransaction) {
        bulkPutCalledInsideCallback = true;
        executionOrder.push("bulkPut");
      }
      return [];
    }) as unknown as typeof db.matches.bulkPut);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    await waitFor(() => {
      expect(db.transaction).toHaveBeenCalledWith(
        "rw",
        db.matches,
        expect.any(Function),
      );
      expect(bulkGetCalledInsideCallback).toBe(true);
      expect(bulkPutCalledInsideCallback).toBe(true);
      expect(executionOrder).toEqual([
        "transaction-start",
        "bulkGet",
        "bulkPut",
        "transaction-end",
      ]);
      expect(db.matches.bulkPut).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: "match-101",
            homeScore: 8,
            guestScore: 6,
          }),
        ]),
      );
    });
  });

  it("should skip bulkPut when transaction-time read returns an active local draft", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    let competingDraftWritten = false;

    vi.mocked(db.transaction).mockImplementationOnce((async (
      _mode: string,
      _tables: unknown,
      callback: () => Promise<void>,
    ) => {
      // Competing process wrote an unfinished draft to IndexedDB right before transaction read completes
      competingDraftWritten = true;
      await callback();
    }) as unknown as typeof db.transaction);

    vi.mocked(db.matches.bulkGet).mockImplementation((async (ids: string[]) => {
      if (competingDraftWritten) {
        // Return active local draft written concurrently by competing process
        return [
          {
            id: ids[0],
            tournamentId: "tourn-1",
            homeTeamId: "home-team-1",
            guestTeamId: "guest-team-2",
            scheduledAt: "2026-08-25T15:00:00.000Z",
            matchNumber: "1",
            venue: "Pool 1",
            temperature: 25,
            homeScore: null,
            guestScore: null,
            createdAt: "2026-08-25T14:00:00.000Z",
          },
        ];
      }
      return [];
    }) as unknown as typeof db.matches.bulkGet);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    await waitFor(() => {
      expect(db.transaction).toHaveBeenCalledWith(
        "rw",
        db.matches,
        expect.any(Function),
      );
      expect(db.matches.bulkGet).toHaveBeenCalledWith(["match-101"]);
      // Draft record returned during transaction read: bulkPut is skipped
      expect(db.matches.bulkPut).not.toHaveBeenCalled();
    });
  });

  it("should ignore stale report-opening requests if a newer report request is triggered concurrently", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
      {
        ...mockMatches[0],
        id: "match-slow-1",
        tournamentId: "",
        homeTeamName: "Slow Team 1",
      },
      {
        ...mockMatches[0],
        id: "match-fast-2",
        homeTeamName: "Fast Team 2",
        trackedTeamId: "home-team-1",
      },
    ]);

    let resolveSlowGet: (value: unknown) => void;
    const slowPromise = new Promise((resolve) => {
      resolveSlowGet = resolve;
    });

    vi.mocked(db.matches.get).mockImplementation(((id: string) => {
      if (id === "match-slow-1") {
        return slowPromise as never;
      }
      return Promise.resolve(undefined) as never;
    }) as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Slow Team 1")).toBeDefined();

    const viewReportButtons = screen.getAllByRole("button", {
      name: /View Report/i,
    });

    // Trigger report opening for the first match (pending slow async Dexie lookup)
    fireEvent.click(viewReportButtons[0]);
    expect(db.matches.get).toHaveBeenCalledWith("match-slow-1");

    // Immediately trigger report opening for the second match
    fireEvent.click(viewReportButtons[1]);

    // Fast match resolves modal first
    const reportModal = await screen.findByTestId("report-modal");
    expect(reportModal).toHaveTextContent("team: home-team-1");

    // Resolve and flush slowPromise inside act
    await act(async () => {
      resolveSlowGet!({ id: "match-slow-1", tournamentId: "tourn-1" });
      await slowPromise;
    });

    // Verify modal state was not overwritten by the stale initial request
    expect(screen.getByTestId("report-modal")).toHaveTextContent(
      "team: home-team-1",
    );
    expect(screen.getByTestId("report-modal")).not.toHaveTextContent(
      "team: guest-team-2",
    );
  });

  it("should protect unfinished local draft from untracking and show user-facing feedback", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );
    vi.mocked(db.matches.get).mockResolvedValueOnce({
      id: "match-101",
      tournamentId: "tourn-1",
      homeTeamId: "home-team-1",
      guestTeamId: "guest-team-2",
      scheduledAt: "2026-08-25T15:00:00.000Z",
      homeScore: null,
      guestScore: null,
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

    await waitFor(() => {
      expect(db.matches.get).toHaveBeenCalledWith("match-101");
      expect(userMatchService.uncatchMatch).not.toHaveBeenCalled();
      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toBeDefined();
      expect(
        screen.getByText(
          /untracking is blocked to preserve the active local draft/i,
        ),
      ).toBeDefined();
      expect(screen.getByText("Dolphins")).toBeDefined();
    });
  });

  it("should skip local deletion inside atomic transaction if an active draft is created concurrently during uncatch API call", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    let competitorDraftCreated = false;
    vi.mocked(userMatchService.uncatchMatch).mockImplementationOnce(
      async () => {
        // Competing draft appears while the uncatch API call is in flight
        competitorDraftCreated = true;
      },
    );

    vi.mocked(db.matches.get).mockImplementation(((id: string) => {
      if (competitorDraftCreated) {
        return Promise.resolve({
          id,
          homeScore: null,
          guestScore: null,
        }) as never;
      }
      return Promise.resolve(undefined) as never;
    }) as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

    await waitFor(() => {
      expect(userMatchService.uncatchMatch).toHaveBeenCalledWith(
        "match-101",
        "guest-team-2",
      );
      expect(db.transaction).toHaveBeenCalledTimes(2);
      expect(db.matches.delete).not.toHaveBeenCalled();
    });
  });

  it("should merge existing local record fields (such as userId, selectedTeamId) when sync bulkPut is executed", async () => {
    vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
      mockMatches,
    );

    vi.mocked(db.matches.bulkGet).mockResolvedValueOnce([
      {
        id: "match-101",
        tournamentId: "tourn-1",
        homeTeamId: "home-team-1",
        guestTeamId: "guest-team-2",
        scheduledAt: "2026-08-25T15:00:00.000Z",
        homeScore: 7,
        guestScore: 5,
        userId: "user-owner-123",
        selectedTeamId: "guest-team-2",
      },
    ] as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MyMatchesView />
      </Provider>,
    );

    expect(await screen.findByText("Dolphins")).toBeDefined();

    await waitFor(() => {
      expect(db.matches.bulkPut).toHaveBeenCalledWith([
        expect.objectContaining({
          id: "match-101",
          homeScore: 8,
          guestScore: 6,
          userId: "user-owner-123",
          selectedTeamId: "guest-team-2",
        }),
      ]);
    });
  });
  describe("dual-team tracked matches", () => {
    const HOME_ID = "home-team-1";
    const GUEST_ID = "guest-team-2";
    const dualTeamRows = [
      { ...mockMatches[0], trackedTeamId: GUEST_ID },
      { ...mockMatches[0], trackedTeamId: HOME_ID },
    ];

    const renderView = () =>
      render(
        <Provider store={createTestStore()}>
          <MyMatchesView />
        </Provider>,
      );

    const renderDualTeamView = async () => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
        dualTeamRows,
      );
      const view = renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();
      return view;
    };

    const getBackgroundContainer = () =>
      screen.getByRole("heading", { name: "My Tracked Matches" }).parentElement
        ?.parentElement as HTMLElement;

    it("should render a single card for both tracked teams, mark both as tracked, and cache one record", async () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      await renderDualTeamView();

      expect(screen.getAllByText("Dolphins")).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: "Untrack" })).toHaveLength(1);
      expect(screen.getByText("Home (Tracked)")).toBeDefined();
      expect(screen.getByText("Guest (Tracked)")).toBeDefined();

      await waitFor(() => {
        expect(db.matches.bulkGet).toHaveBeenCalledWith(["match-101"]);
        expect(db.matches.bulkPut).toHaveBeenCalledWith([
          expect.objectContaining({
            id: "match-101",
            trackedTeamId: HOME_ID,
            isLocalDraft: false,
          }),
        ]);
      });
      const duplicateKeyWarnings = consoleErrorSpy.mock.calls.filter((args) =>
        args.some((arg) => String(arg).includes("same key")),
      );
      expect(duplicateKeyWarnings).toEqual([]);
      consoleErrorSpy.mockRestore();
    });

    it("should display the tournament name and match metadata on the card", async () => {
      await renderDualTeamView();

      expect(screen.getByText("Training Cup")).toBeDefined();
      expect(screen.getByText("Match #1 · Pool 1")).toBeDefined();
    });

    it("should skip caching a match whose local record is an active draft of an already-scored match", async () => {
      vi.mocked(db.matches.bulkGet).mockResolvedValueOnce([
        {
          ...mockMatches[0],
          trackedTeamId: GUEST_ID,
          isLocalDraft: true,
        },
      ] as never);

      await renderDualTeamView();

      await waitFor(() => {
        expect(db.matches.bulkGet).toHaveBeenCalledWith(["match-101"]);
      });
      expect(db.matches.bulkPut).not.toHaveBeenCalled();
    });

    it("should open the report for the primary tracked team with the opposing team available to the switcher", async () => {
      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: /View Report/i }));

      expect(await screen.findByTestId("report-modal")).toHaveTextContent(
        `Mock Report Modal (team: ${HOME_ID}, guest: ${GUEST_ID})`,
      );
      expect(getBackgroundContainer()).toHaveAttribute("inert");
    });

    it("should open the report scoped to the Home team only when only Home is tracked", async () => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
        { ...mockMatches[0], trackedTeamId: HOME_ID },
      ]);
      renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: /View Report/i }));

      const modal = await screen.findByTestId("report-modal");
      expect(modal).toHaveTextContent(`team: ${HOME_ID}, guest: )`);
      expect(modal).not.toHaveTextContent(GUEST_ID);
    });

    it("should open the report scoped to the Guest team only when only Guest is tracked", async () => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
        { ...mockMatches[0], trackedTeamId: GUEST_ID },
      ]);
      renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: /View Report/i }));

      const modal = await screen.findByTestId("report-modal");
      expect(modal).toHaveTextContent(`team: ${GUEST_ID}, guest: )`);
      expect(modal).not.toHaveTextContent(HOME_ID);
    });

    it("should disable View Report and not open the report when the tracked team is unrecognized", async () => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce([
        { ...mockMatches[0], trackedTeamId: "unrecognized-team" },
      ]);
      renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();

      const viewReportButton = screen.getByRole("button", {
        name: /View Report/i,
      });
      expect(viewReportButton).toBeDisabled();

      fireEvent.click(viewReportButton);

      expect(screen.queryByTestId("report-modal")).toBeNull();
    });

    it("should ask which team to untrack and keep the card with the remaining tracked team", async () => {
      vi.mocked(userMatchService.uncatchMatch).mockResolvedValueOnce(undefined);
      vi.mocked(db.matches.get).mockResolvedValue({
        ...mockMatches[0],
        trackedTeamId: HOME_ID,
        isLocalDraft: false,
      } as never);

      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

      const dialog = screen.getByRole("dialog", { name: "Untrack Team" });
      expect(dialog.closest("[inert]")).toBeNull();
      expect(getBackgroundContainer()).toHaveAttribute("inert");
      expect(userMatchService.uncatchMatch).not.toHaveBeenCalled();

      const teamSelect = screen.getByLabelText("Team to untrack");
      expect(teamSelect).toHaveValue(HOME_ID);
      fireEvent.change(teamSelect, { target: { value: GUEST_ID } });

      fireEvent.click(screen.getByRole("button", { name: "Confirm Untrack" }));

      await waitFor(() => {
        expect(userMatchService.uncatchMatch).toHaveBeenCalledWith(
          "match-101",
          GUEST_ID,
        );
        expect(db.matches.update).toHaveBeenCalledWith("match-101", {
          trackedTeamId: HOME_ID,
        });
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(getBackgroundContainer()).not.toHaveAttribute("inert");
      expect(screen.getByText("Dolphins")).toBeDefined();
      expect(screen.getByText("Home (Tracked)")).toBeDefined();
      expect(screen.queryByText("Guest (Tracked)")).toBeNull();
      expect(db.matches.delete).not.toHaveBeenCalled();
    });

    it("should untrack the remaining team directly and remove the card once no tracked team remains", async () => {
      vi.mocked(userMatchService.uncatchMatch).mockResolvedValue(undefined);

      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: "Untrack" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm Untrack" }));

      await waitFor(() => {
        expect(userMatchService.uncatchMatch).toHaveBeenCalledWith(
          "match-101",
          HOME_ID,
        );
        expect(screen.queryByText("Home (Tracked)")).toBeNull();
        expect(screen.getByText("Guest (Tracked)")).toBeDefined();
      });

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Untrack" }),
        ).not.toBeDisabled();
      });
      fireEvent.click(screen.getByRole("button", { name: "Untrack" }));

      await waitFor(() => {
        expect(userMatchService.uncatchMatch).toHaveBeenLastCalledWith(
          "match-101",
          GUEST_ID,
        );
        expect(db.matches.delete).toHaveBeenCalledWith("match-101");
        expect(screen.queryByText("Dolphins")).toBeNull();
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("should close the untrack dialog without untracking when cancelled", async () => {
      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: "Untrack" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(getBackgroundContainer()).not.toHaveAttribute("inert");
      expect(userMatchService.uncatchMatch).not.toHaveBeenCalled();
    });

    it("should block a dual-team untrack while an already-scored match has an active local draft", async () => {
      vi.mocked(db.matches.get).mockResolvedValue({
        ...mockMatches[0],
        trackedTeamId: GUEST_ID,
        isLocalDraft: true,
      } as never);

      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: "Untrack" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm Untrack" }));

      expect(
        await screen.findByText(
          "Cannot untrack match: untracking is blocked to preserve the active local draft. Please complete or discard the draft before untracking the match.",
        ),
      ).toBeDefined();
      expect(userMatchService.uncatchMatch).not.toHaveBeenCalled();
      expect(db.matches.update).not.toHaveBeenCalled();
      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(screen.getByText("Guest (Tracked)")).toBeDefined();
    });

    it("should ignore duplicate untrack requests while one is in flight", async () => {
      let resolveUncatch: () => void = () => {};
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
        mockMatches,
      );
      vi.mocked(userMatchService.uncatchMatch).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveUncatch = resolve;
        }),
      );

      renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();

      const untrackButton = screen.getByRole("button", { name: "Untrack" });
      fireEvent.click(untrackButton);
      fireEvent.click(untrackButton);

      await waitFor(() => {
        expect(untrackButton).toBeDisabled();
        expect(userMatchService.uncatchMatch).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        resolveUncatch();
      });

      await waitFor(() => {
        expect(screen.queryByText("Dolphins")).toBeNull();
      });
      expect(userMatchService.uncatchMatch).toHaveBeenCalledTimes(1);
    });

    it("should let the user choose which tracked team to share", async () => {
      vi.mocked(userMatchService.addUserToTrackedMatch).mockResolvedValueOnce(
        undefined,
      );

      await renderDualTeamView();

      fireEvent.click(screen.getByRole("button", { name: "Share" }));

      const dialog = screen.getByRole("dialog", {
        name: "Share Match with User",
      });
      expect(dialog.closest("[inert]")).toBeNull();
      expect(getBackgroundContainer()).toHaveAttribute("inert");

      const teamSelect = screen.getByLabelText("Team to share");
      expect(teamSelect).toHaveValue(HOME_ID);
      fireEvent.change(teamSelect, { target: { value: GUEST_ID } });
      fireEvent.change(screen.getByLabelText("User email"), {
        target: { value: "assistant@tta.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Confirm Share" }));

      await waitFor(() => {
        expect(userMatchService.addUserToTrackedMatch).toHaveBeenCalledWith(
          "match-101",
          GUEST_ID,
          "assistant@tta.com",
        );
      });
    });

    it("should share a single tracked team directly without a team picker", async () => {
      vi.mocked(userMatchService.getCatchedMatches).mockResolvedValueOnce(
        mockMatches,
      );

      renderView();
      expect(await screen.findByText("Dolphins")).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(screen.queryByRole("combobox")).toBeNull();
      expect(screen.getByText("Guest: Sharks")).toBeDefined();
    });

    describe("share auto-close timer", () => {
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      const shareWithAssistant = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Share" }));
        fireEvent.change(screen.getByPlaceholderText("user@example.com"), {
          target: { value: "assistant@tta.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Confirm Share" }));
        expect(
          await screen.findByText(
            "Match successfully shared with assistant@tta.com",
          ),
        ).toBeDefined();
      };

      it("should show the success output and close the dialog automatically", async () => {
        vi.mocked(userMatchService.addUserToTrackedMatch).mockResolvedValue(
          undefined,
        );
        await renderDualTeamView();

        await shareWithAssistant();
        expect(
          screen
            .getByText("Match successfully shared with assistant@tta.com")
            .closest("output"),
        ).not.toBeNull();

        await act(async () => {
          vi.advanceTimersByTime(1500);
        });

        expect(screen.queryByRole("dialog")).toBeNull();
      });

      it("should cancel the pending auto-close when the dialog is closed manually", async () => {
        vi.mocked(userMatchService.addUserToTrackedMatch).mockResolvedValue(
          undefined,
        );
        await renderDualTeamView();

        await shareWithAssistant();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        fireEvent.click(screen.getByRole("button", { name: "Share" }));

        await act(async () => {
          vi.advanceTimersByTime(2000);
        });

        expect(
          screen.getByRole("dialog", { name: "Share Match with User" }),
        ).toBeDefined();
      });

      it("should clear the pending auto-close on unmount", async () => {
        vi.mocked(userMatchService.addUserToTrackedMatch).mockResolvedValue(
          undefined,
        );
        const view = await renderDualTeamView();

        await shareWithAssistant();
        const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

        view.unmount();

        expect(clearTimeoutSpy).toHaveBeenCalled();
        clearTimeoutSpy.mockRestore();
      });
    });
  });
});
