import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterAll,
} from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { SyncStatusBadge } from "../components/SyncStatusBadge";
import {
  getMatchSyncStatus,
  syncCompletedMatchPeriods,
  type CompletedPeriodSyncResult,
  type MatchSyncStatus,
} from "../../../services/syncService";
import { SYNC_BADGE_TITLES } from "../utils/syncStatusUtils";

const ACTIVE_MATCH_ID = "active-match-123";
const ACTIVE_TEAM_ID = "active-team-456";

vi.mock("react-redux", () => ({
  useSelector: vi.fn((selector) =>
    selector({
      match: {
        activeMatchId: "active-match-123",
        activeTeamId: "active-team-456",
      },
    }),
  ),
}));

vi.mock("../../../services/syncService", () => ({
  getMatchSyncStatus: vi.fn(),
  syncCompletedMatchPeriods: vi.fn(),
}));

vi.mock("dexie", () => ({
  liveQuery: <T,>(fn: () => Promise<T>) => ({
    subscribe: (observer: {
      next: (val: T) => void;
      error: (err: unknown) => void;
    }) => {
      fn().then(observer.next).catch(observer.error);
      return { unsubscribe: vi.fn() };
    },
  }),
}));

const buildStatus = (
  overrides: Partial<MatchSyncStatus> = {},
): MatchSyncStatus => ({
  readyPeriodNumbers: [],
  readyItemCount: 0,
  inProgressItemCount: 0,
  queuedItemCount: 0,
  ...overrides,
});

const SYNC_RESULT: CompletedPeriodSyncResult = {
  processedQueueItems: 0,
  uploadedPeriodNumbers: [1],
};

const setNavigatorOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
};

describe("SyncStatusBadge Component", () => {
  const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "onLine",
  );

  beforeEach(() => {
    vi.clearAllMocks();
    setNavigatorOnline(true);
    vi.mocked(getMatchSyncStatus).mockResolvedValue(buildStatus());
    vi.mocked(syncCompletedMatchPeriods).mockResolvedValue(SYNC_RESULT);
  });

  afterAll(() => {
    if (originalOnLineDescriptor) {
      Object.defineProperty(navigator, "onLine", originalOnLineDescriptor);
    } else {
      // @ts-expect-error - Remove mocked instance property if descriptor didn't exist
      delete navigator.onLine;
    }
  });

  it("renders a disabled Online badge when everything is synced", async () => {
    render(<SyncStatusBadge />);

    const badgeButton = await screen.findByRole("button", {
      name: /online/i,
    });
    expect(badgeButton).toBeDisabled();
    expect(badgeButton).toHaveAttribute("title", SYNC_BADGE_TITLES.upToDate);
    expect(screen.queryByText(/to sync/i)).not.toBeInTheDocument();
    expect(getMatchSyncStatus).toHaveBeenCalledWith(
      ACTIVE_MATCH_ID,
      ACTIVE_TEAM_ID,
    );
  });

  it("enables the badge with a ready count when completed periods are pending", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ readyPeriodNumbers: [1, 2], readyItemCount: 7 }),
    );

    render(<SyncStatusBadge />);

    expect(await screen.findByText("7 to sync")).toBeInTheDocument();
    const badgeButton = screen.getByRole("button");
    expect(badgeButton).toBeEnabled();
    expect(badgeButton).toHaveAttribute(
      "title",
      "Click to sync completed periods 1, 2 (7 changes).",
    );
  });

  it("keeps the badge disabled when only edits of the active period are pending", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ inProgressItemCount: 4 }),
    );

    render(<SyncStatusBadge />);

    expect(await screen.findByText("4 in period")).toBeInTheDocument();
    const badgeButton = screen.getByRole("button");
    expect(badgeButton).toBeDisabled();
    expect(badgeButton).toHaveAttribute(
      "title",
      "4 local changes of the current period will be ready to sync after the period ends.",
    );
    expect(screen.queryByText(/to sync/i)).not.toBeInTheDocument();

    fireEvent.click(badgeButton);
    expect(syncCompletedMatchPeriods).not.toHaveBeenCalled();
  });

  it("distinguishes completed-period changes and queued requests from active-period edits", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({
        readyPeriodNumbers: [1],
        readyItemCount: 5,
        inProgressItemCount: 2,
        queuedItemCount: 1,
      }),
    );

    render(<SyncStatusBadge />);

    expect(await screen.findByText("6 to sync")).toBeInTheDocument();
    expect(screen.getByText("2 in period")).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute(
      "title",
      "Click to sync completed period 1 (5 changes) and 1 queued request. 2 local changes of the current period will be ready to sync after the period ends.",
    );
  });

  it("offers a sync when only queued requests such as an offline uncatch are pending", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ queuedItemCount: 1 }),
    );

    render(<SyncStatusBadge />);

    expect(await screen.findByText("1 to sync")).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute(
      "title",
      "Click to sync 1 queued request.",
    );
  });

  it("triggers completed-period sync for the active match and team on click and blocks re-entry while syncing", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ readyPeriodNumbers: [1], readyItemCount: 3 }),
    );
    let resolveSync: (result: CompletedPeriodSyncResult) => void = () => {};
    vi.mocked(syncCompletedMatchPeriods).mockReturnValueOnce(
      new Promise<CompletedPeriodSyncResult>((resolve) => {
        resolveSync = resolve;
      }),
    );

    render(<SyncStatusBadge />);
    await screen.findByText("3 to sync");
    const badgeButton = screen.getByRole("button");

    fireEvent.click(badgeButton);

    expect(syncCompletedMatchPeriods).toHaveBeenCalledTimes(1);
    expect(syncCompletedMatchPeriods).toHaveBeenCalledWith(
      ACTIVE_MATCH_ID,
      ACTIVE_TEAM_ID,
    );
    expect(badgeButton).toBeDisabled();
    expect(badgeButton).toHaveAttribute("title", SYNC_BADGE_TITLES.syncing);

    fireEvent.click(badgeButton);
    expect(syncCompletedMatchPeriods).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSync(SYNC_RESULT);
    });

    await waitFor(() => {
      expect(badgeButton).toBeEnabled();
    });
  });

  it("handles a rejected manual sync gracefully", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ readyPeriodNumbers: [1], readyItemCount: 1 }),
    );
    vi.mocked(syncCompletedMatchPeriods).mockRejectedValueOnce(
      new Error("Network fail"),
    );

    render(<SyncStatusBadge />);
    await screen.findByText("1 to sync");

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Manual background sync failed:",
        expect.any(Error),
      );
    });
    await waitFor(() => {
      expect(screen.getByRole("button")).toBeEnabled();
    });

    consoleSpy.mockRestore();
  });

  it("switches to a disabled Offline badge on the offline event and never syncs", async () => {
    vi.mocked(getMatchSyncStatus).mockResolvedValue(
      buildStatus({ readyPeriodNumbers: [1], readyItemCount: 2 }),
    );

    render(<SyncStatusBadge />);
    await screen.findByText("2 to sync");

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });

    const badgeButton = screen.getByRole("button", { name: /offline/i });
    expect(badgeButton).toBeDisabled();
    expect(badgeButton).toHaveAttribute("title", SYNC_BADGE_TITLES.offline);

    fireEvent.click(badgeButton);
    expect(syncCompletedMatchPeriods).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.getByRole("button", { name: /online/i })).toBeEnabled();
  });

  it("starts offline when the browser reports no connectivity", async () => {
    setNavigatorOnline(false);

    render(<SyncStatusBadge />);

    const badgeButton = await screen.findByRole("button", {
      name: /offline/i,
    });
    expect(badgeButton).toBeDisabled();
  });

  it("logs local sync status query failures", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getMatchSyncStatus).mockRejectedValueOnce(
      new Error("IndexedDB failure"),
    );

    render(<SyncStatusBadge />);

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to query local sync status:",
        expect.any(Error),
      );
    });
    expect(screen.getByRole("button")).toBeDisabled();

    consoleSpy.mockRestore();
  });
});
