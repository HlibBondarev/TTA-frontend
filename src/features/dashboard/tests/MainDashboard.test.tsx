import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { MainDashboard } from "../components/MainDashboard";
import navigationReducer, {
  type AppCurrentView,
} from "../../../store/slices/navigationSlice";
import {
  checkUnfinishedMatch,
  discardUnfinishedMatch,
  StaleUserError,
} from "../../../services/hydrationService";

const mockLogout = vi.fn();
let mockUser = { email: "coach@tta.com", sub: "auth0|user-coach" };

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    get user() {
      return mockUser;
    },
    logout: mockLogout,
  }),
}));

vi.mock("../../../services/hydrationService", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    checkUnfinishedMatch: vi.fn().mockResolvedValue(null),
    discardUnfinishedMatch: vi.fn().mockResolvedValue(undefined),
  };
});

const createTestStore = () => {
  return configureStore({
    reducer: {
      navigation: navigationReducer,
    },
  });
};

describe("MainDashboard Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkUnfinishedMatch).mockReset().mockResolvedValue(null);
    vi.mocked(discardUnfinishedMatch).mockReset().mockResolvedValue(undefined);
    mockUser = { email: "coach@tta.com", sub: "auth0|user-coach" };
  });

  it("should render user profile and navigation cards when no unfinished match exists", async () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(screen.getByText("coach@tta.com")).toBeDefined();
    expect(screen.getByText("TTA Hub Navigation")).toBeDefined();
    expect(await screen.findByText("Quick Start Match")).toBeDefined();
    expect(screen.getByText("My Tracked Matches")).toBeDefined();
    expect(screen.getByText("Tournaments")).toBeDefined();
  });

  it("should hide Quick Start Match card when active unfinished match exists for current user", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("region", { name: "Session Recovery Prompt" }),
      ).toBeDefined();
    });

    expect(screen.queryByText("Quick Start Match")).toBeNull();
  });

  it("should display user name when email is missing, or 'User' when both email and name are missing", () => {
    mockUser = { email: "", name: "Coach Alex" } as never;
    const store = createTestStore();
    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );
    expect(screen.getByText("Coach Alex")).toBeDefined();

    mockUser = { email: "", name: "" } as never;
    rerender(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );
    expect(screen.getByText("User")).toBeDefined();
  });

  it("should use user.email as currentUserId when user.sub is missing", async () => {
    mockUser = { email: "no-sub@tta.com", sub: undefined as never };
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-email-user",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      userId: "no-sub@tta.com",
    } as never);

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("no-sub@tta.com");
    });
    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();
  });

  it("should handle error when checkUnfinishedMatch rejects and keep Quick Start Match hidden", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(checkUnfinishedMatch).mockRejectedValueOnce(
      new Error("DB read error"),
    );
    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to check unfinished match:",
        expect.any(Error),
      );
    });

    expect(screen.queryByText("Quick Start Match")).toBeNull();
    consoleSpy.mockRestore();
  });

  it("should not update state if component unmounts while checkUnfinishedMatch is pending", async () => {
    let resolveMatch: (val: never) => void = () => {};
    const pendingPromise = new Promise<never>((resolve) => {
      resolveMatch = resolve;
    });
    vi.mocked(checkUnfinishedMatch).mockReturnValueOnce(pendingPromise);

    const store = createTestStore();
    const { unmount } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-coach");

    unmount();
    await act(async () => {
      resolveMatch({ id: "m-unmounted", userId: "auth0|user-coach" } as never);
    });

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();
  });

  it("should handle error when discardUnfinishedMatch rejects in handleDiscard and display alert", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      trackedTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    vi.mocked(discardUnfinishedMatch).mockRejectedValueOnce(
      new Error("Discard network failure"),
    );

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const discardBtn = await screen.findByRole("button", {
      name: /Discard Match/i,
    });
    fireEvent.click(discardBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Discard network failure");

    expect(consoleSpy).toHaveBeenCalledWith(
      "Failed to discard unfinished match:",
      expect.any(Error),
    );
    consoleSpy.mockRestore();
  });

  it("should execute checkFreshness callback during discardUnfinishedMatch and handle StaleUserError silently", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-stale-discard",
      homeTeamId: "t1",
      guestTeamId: "t2",
      userId: "auth0|user-coach",
    } as never);

    vi.mocked(discardUnfinishedMatch).mockImplementationOnce(
      async (_id, _team, checkFreshness) => {
        checkFreshness?.();
        throw new StaleUserError("User changed during discard");
      },
    );

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const discardBtn = await screen.findByRole("button", {
      name: /Discard Match/i,
    });
    fireEvent.click(discardBtn);

    await waitFor(() => {
      expect(discardUnfinishedMatch).toHaveBeenCalledWith(
        "m-stale-discard",
        "",
        expect.any(Function),
        "auth0|user-coach",
      );
    });

    expect(consoleSpy).not.toHaveBeenCalledWith(
      "Failed to discard unfinished match:",
      expect.any(Error),
    );
    consoleSpy.mockRestore();
  });

  it("should throw StaleUserError from checkFreshness callback when active account changes mid-discard", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-fresh-check",
      homeTeamId: "t1",
      guestTeamId: "t2",
      userId: "auth0|user-coach",
    } as never);

    let capturedFreshnessCheck: (() => void) | undefined;
    vi.mocked(discardUnfinishedMatch).mockImplementationOnce(
      async (_id, _team, checkFreshness) => {
        capturedFreshnessCheck = checkFreshness;
      },
    );

    const store = createTestStore();
    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const discardBtn = await screen.findByRole("button", {
      name: /Discard Match/i,
    });
    fireEvent.click(discardBtn);

    await waitFor(() => {
      expect(capturedFreshnessCheck).toBeDefined();
    });

    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(() => capturedFreshnessCheck?.()).toThrow(StaleUserError);
  });

  it("should complete handleResume gracefully when onResumeMatch prop is not provided", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-no-prop-resume",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(resumeBtn).not.toBeDisabled();
    });
  });

  it("should reset activeOp in finally block and display alert banner when onResumeMatch rejects with error", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onResumeMatchMock = vi
      .fn()
      .mockRejectedValue(new Error("Resume failed"));
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-err-resume",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalled();
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Resume failed");

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Resume Match/i }),
      ).not.toBeDisabled();
    });
    consoleSpy.mockRestore();
  });

  it("should resolve selectedTeamId or empty string fallback for teamToResume and teamToDiscard", async () => {
    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-selected",
      homeTeamId: "",
      guestTeamId: "",
      selectedTeamId: "team-selected-99",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith(
        "m-unfinished-selected",
        "team-selected-99",
      );
    });
  });

  it("should log an error, display alert, and not invoke onResumeMatch when all team IDs are empty", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-empty-teams",
      homeTeamId: "",
      guestTeamId: "",
      trackedTeamId: "",
      selectedTeamId: "",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Missing team identity for interrupted match.",
    );

    expect(consoleSpy).toHaveBeenCalledWith(
      "Failed to resume unfinished match:",
      expect.any(Error),
    );
    expect(onResumeMatchMock).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("should fallback to timestamp token generator when crypto.randomUUID is unavailable", async () => {
    const originalCrypto = globalThis.crypto;
    // @ts-expect-error Mocking missing crypto API
    delete globalThis.crypto;

    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith(
        "m-unfinished-123",
        "team-1",
      );
    });

    globalThis.crypto = originalCrypto;
  });

  it("should display Session Recovery prompt when an unfinished match is found for current user", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-coach");
    });

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();
    expect(screen.getByText(/Interrupted Match Found/i)).toBeDefined();
  });

  it("should not display unfinished match recovery prompt if current user does not match the unfinished match owner", async () => {
    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce(null);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();
  });

  it("should clear unfinished match prompt immediately on user account change and not expose previous account's match during deferred lookup", async () => {
    const userAMatch = {
      id: "m-userA-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    };

    let resolveUserBLookup: (val: null) => void = () => {};
    const deferredUserBLookup = new Promise<null>((resolve) => {
      resolveUserBLookup = resolve;
    });

    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(userAMatch);
      }
      if (userId === "auth0|user-B") {
        return deferredUserBLookup;
      }
      return Promise.resolve(null);
    });

    const store = createTestStore();

    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };

    rerender(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();

    resolveUserBLookup(null);

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();
  });

  it("should trigger onResumeMatch callback when clicking Resume Match button", async () => {
    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-home-abc",
      guestTeamId: "team-guest-xyz",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith(
        "m-unfinished-123",
        "team-home-abc",
      );
    });
  });

  it("should trigger onResumeMatch with guestTeamId when trackedTeamId or selectedTeamId corresponds to guest team", async () => {
    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-456",
      homeTeamId: "team-home-abc",
      guestTeamId: "team-guest-xyz",
      trackedTeamId: "team-guest-xyz",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith(
        "m-unfinished-456",
        "team-guest-xyz",
      );
    });
  });

  it("should invoke discardUnfinishedMatch with matchId and trackedTeamId, then purge prompt when clicking Discard Match button", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      trackedTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    });

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const discardBtn = await screen.findByRole("button", {
      name: /Discard Match/i,
    });
    fireEvent.click(discardBtn);

    await waitFor(() => {
      expect(discardUnfinishedMatch).toHaveBeenCalledWith(
        "m-unfinished-123",
        "team-2",
        expect.any(Function),
        "auth0|user-coach",
      );
      expect(
        screen.queryByRole("region", { name: "Session Recovery Prompt" }),
      ).toBeNull();
    });
  });

  it.each<{ cardText: string; expectedView: AppCurrentView }>([
    { cardText: "My Tracked Matches", expectedView: "MY_MATCHES" },
    { cardText: "Tournaments", expectedView: "TOURNAMENTS" },
  ])(
    `should dispatch setCurrentView('\${
      expectedView
    }') when clicking \${
      cardText
    } card`,
    ({ cardText, expectedView }) => {
      const store = createTestStore();

      render(
        <Provider store={store}>
          <MainDashboard />
        </Provider>,
      );

      fireEvent.click(screen.getByText(cardText));

      expect(store.getState().navigation.currentView).toBe(expectedView);
    },
  );

  it("should invoke logout when clicking Log Out button", () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Log Out/i }));

    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it("should preserve newer account's unfinished match if account changes while discard is pending", async () => {
    const userAMatch = {
      id: "m-userA-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    };

    const userBMatch = {
      id: "m-userB-456",
      homeTeamId: "team-3",
      guestTeamId: "team-4",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-B",
    };

    let resolveDiscard: () => void = () => {};
    const deferredDiscard = new Promise<void>((resolve) => {
      resolveDiscard = resolve;
    });

    vi.mocked(discardUnfinishedMatch).mockReturnValueOnce(deferredDiscard);
    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(userAMatch);
      }
      if (userId === "auth0|user-B") {
        return Promise.resolve(userBMatch);
      }
      return Promise.resolve(null);
    });

    const store = createTestStore();

    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    const discardBtn = screen.getByRole("button", { name: /Discard Match/i });
    fireEvent.click(discardBtn);

    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    resolveDiscard();

    await waitFor(() => {
      expect(
        screen.getByRole("region", { name: "Session Recovery Prompt" }),
      ).toBeDefined();
      expect(screen.getByText("ID: m-userB-...")).toBeDefined();
    });
  });

  it("should enable account B's recovery buttons when account switches to User B while User A's recovery operation is pending", async () => {
    const userAMatch = {
      id: "m-userA-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    };

    const userBMatch = {
      id: "m-userB-456",
      homeTeamId: "team-3",
      guestTeamId: "team-4",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-B",
    };

    let resolveUserAResume: () => void = () => {};
    const deferredUserAResume = new Promise<void>((resolve) => {
      resolveUserAResume = resolve;
    });

    const onResumeMatchMock = vi.fn().mockImplementation((matchId) => {
      if (matchId === "m-userA-123") {
        return deferredUserAResume;
      }
      return Promise.resolve();
    });

    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(userAMatch);
      }
      if (userId === "auth0|user-B") {
        return Promise.resolve(userBMatch);
      }
      return Promise.resolve(null);
    });

    const store = createTestStore();

    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();

    const resumeBtnA = screen.getByRole("button", { name: /Resume Match/i });
    fireEvent.click(resumeBtnA);

    expect(onResumeMatchMock).toHaveBeenCalledWith("m-userA-123", "team-1");

    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    const resumeBtnB = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    const discardBtnB = screen.getByRole("button", {
      name: /Discard Match/i,
    });

    expect(resumeBtnB).not.toBeDisabled();
    expect(discardBtnB).not.toBeDisabled();

    fireEvent.click(resumeBtnB);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith("m-userB-456", "team-3");
    });

    resolveUserAResume();
  });

  it("should not display session recovery prompt if unfinished match lacks userId property", async () => {
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-no-user-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-coach");
    });

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();
  });

  it("should invalidate resume request if authenticated user identity changes while resume is in-flight", async () => {
    const userAMatch = {
      id: "m-userA-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    };

    let resolveResume: () => void = () => {};
    const deferredResume = new Promise<void>((resolve) => {
      resolveResume = resolve;
    });

    const onResumeMatchMock = vi.fn().mockReturnValue(deferredResume);

    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(userAMatch);
      }
      return Promise.resolve(null);
    });

    const store = createTestStore();

    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    expect(onResumeMatchMock).toHaveBeenCalledWith("m-userA-123", "team-1");

    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    resolveResume();

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    expect(
      screen.queryByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeNull();
  });

  it("should resolve guestTeamId fallback for teamToResume when tracked/selected and homeTeamId are missing", async () => {
    const onResumeMatchMock = vi.fn().mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce({
      id: "m-unfinished-guest",
      homeTeamId: "",
      guestTeamId: "team-guest-fallback",
      tournamentId: "",
      scheduledAt: "",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "",
      userId: "auth0|user-coach",
    } as never);

    const store = createTestStore();

    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(onResumeMatchMock).toHaveBeenCalledWith(
        "m-unfinished-guest",
        "team-guest-fallback",
      );
    });
  });

  it("should clear recoveryError state when currentUserId changes and render new account's match prompt without stale alert", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onResumeMatchMock = vi
      .fn()
      .mockRejectedValue(new Error("Resume failed for User A"));

    const matchUserA = {
      id: "m-userA-123",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      userId: "auth0|user-coach",
    };

    const matchUserB = {
      id: "m-userB-456",
      homeTeamId: "team-3",
      guestTeamId: "team-4",
      userId: "auth0|user-B",
    };

    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(matchUserA as never);
      }
      if (userId === "auth0|user-B") {
        return Promise.resolve(matchUserB as never);
      }
      return Promise.resolve(null);
    });

    const store = createTestStore();
    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtnA = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    fireEvent.click(resumeBtnA);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Resume failed for User A",
    );

    // Switch account to User B
    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    await waitFor(() => {
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|user-B");
    });

    // Verify recovery prompt for User B is visible with User B's match ID
    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();
    expect(screen.getByText("ID: m-userB-...")).toBeDefined();

    // Verify stale alert from User A is absent
    expect(screen.queryByRole("alert")).toBeNull();

    consoleSpy.mockRestore();
  });

  it("should suppress discard failure error when account switches while discard is in-flight", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    let rejectDiscard: (err: Error) => void = () => {};
    const deferredDiscard = new Promise<void>((_, reject) => {
      rejectDiscard = reject;
    });

    const matchUserA = {
      id: "m-userA-discard",
      homeTeamId: "t1",
      guestTeamId: "t2",
      userId: "auth0|user-coach",
    };

    const matchUserB = {
      id: "m-userB-discard",
      homeTeamId: "t3",
      guestTeamId: "t4",
      userId: "auth0|user-B",
    };

    vi.mocked(checkUnfinishedMatch).mockImplementation((userId) => {
      if (userId === "auth0|user-coach") {
        return Promise.resolve(matchUserA as never);
      }
      if (userId === "auth0|user-B") {
        return Promise.resolve(matchUserB as never);
      }
      return Promise.resolve(null);
    });

    vi.mocked(discardUnfinishedMatch).mockReturnValueOnce(deferredDiscard);

    const store = createTestStore();
    const { rerender } = render(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    const discardBtn = await screen.findByRole("button", {
      name: /Discard Match/i,
    });
    fireEvent.click(discardBtn);

    // Switch account to User B while discard is in-flight
    mockUser = { email: "userB@tta.com", sub: "auth0|user-B" };
    rerender(
      <Provider store={store}>
        <MainDashboard />
      </Provider>,
    );

    // Wait for User B's recovery prompt to appear
    expect(
      await screen.findByRole("region", { name: "Session Recovery Prompt" }),
    ).toBeDefined();
    expect(screen.getByText("ID: m-userB-...")).toBeDefined();

    // Reject discard API call after user switch
    await act(async () => {
      rejectDiscard(new Error("Discard network failure for User A"));
    });

    // Verify stale alert is not presented to User B on their recovery prompt
    expect(screen.queryByRole("alert")).toBeNull();

    consoleSpy.mockRestore();
  });

  it("should display fallback alert messages when resume or discard rejects with empty/whitespace Error or non-Error value", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const matchFixture = {
      id: "m-empty-err",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      trackedTeamId: "team-1",
      userId: "auth0|user-coach",
    };

    vi.mocked(checkUnfinishedMatch).mockResolvedValueOnce(
      matchFixture as never,
    );
    const onResumeMatchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("   "))
      .mockRejectedValueOnce("string failure");

    vi.mocked(discardUnfinishedMatch)
      .mockRejectedValueOnce(new Error(""))
      .mockRejectedValueOnce({ code: 500 });

    const store = createTestStore();
    render(
      <Provider store={store}>
        <MainDashboard onResumeMatch={onResumeMatchMock} />
      </Provider>,
    );

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Match/i,
    });
    const discardBtn = screen.getByRole("button", {
      name: /Discard Match/i,
    });

    // Whitespace-only Error in handleResume -> fallback message
    fireEvent.click(resumeBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to resume match. Please check match data or discard session.",
    );

    // Non-Error rejection in handleResume -> fallback message
    fireEvent.click(resumeBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to resume match. Please check match data or discard session.",
    );

    // Empty Error message in handleDiscard -> fallback message
    fireEvent.click(discardBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to discard unfinished match.",
    );

    // Non-Error rejection in handleDiscard -> fallback message
    fireEvent.click(discardBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to discard unfinished match.",
    );

    consoleSpy.mockRestore();
  });

  describe("Match Studio card", () => {
    const renderDashboard = async (isGlobalAdmin?: boolean) => {
      const store = createTestStore();
      await act(async () => {
        render(
          <Provider store={store}>
            <MainDashboard isGlobalAdmin={isGlobalAdmin} />
          </Provider>,
        );
      });
      return store;
    };

    const getCardTitles = () =>
      screen
        .getAllByRole("heading", { level: 3 })
        .map(({ textContent }) => textContent);

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each([undefined, false])(
      "should stay hidden when isGlobalAdmin is %s",
      async (isGlobalAdmin) => {
        await renderDashboard(isGlobalAdmin);

        expect(getCardTitles()).toEqual([
          "Quick Start Match",
          "My Tracked Matches",
          "Tournaments",
        ]);
      },
    );

    it("should be the fourth card of a global administrator and open the workspace", async () => {
      vi.stubGlobal("innerWidth", 1024);
      const store = await renderDashboard(true);
      expect(getCardTitles()).toEqual([
        "Quick Start Match",
        "My Tracked Matches",
        "Tournaments",
        "Match Studio",
      ]);
      expect(screen.queryByText("Desktop only")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Match Studio/ }));

      expect(store.getState().navigation.currentView).toBe("MATCH_STUDIO");
    });

    it("should stay visible while an unfinished match waits", async () => {
      vi.mocked(checkUnfinishedMatch).mockResolvedValue({
        id: "m-1",
        homeTeamId: "team-1",
        userId: "auth0|user-coach",
      } as never);

      await renderDashboard(true);

      expect(
        screen.getByRole("region", { name: "Session Recovery Prompt" }),
      ).toBeInTheDocument();
      expect(getCardTitles()).not.toContain("Quick Start Match");
      expect(
        screen.getByRole("button", { name: /Match Studio/ }),
      ).toBeEnabled();
    });

    it("should be disabled with an explanation below the desktop width", async () => {
      vi.stubGlobal("innerWidth", 1023);
      const store = await renderDashboard(true);

      const card = screen.getByRole("button", { name: /Match Studio/ });
      expect(card).toBeDisabled();
      expect(card).toHaveTextContent("Desktop only");
      expect(card).toHaveTextContent("Requires a desktop screen (≥ 1024px)");
      fireEvent.click(card);

      expect(store.getState().navigation.currentView).toBe("HUB");
    });
  });
});
