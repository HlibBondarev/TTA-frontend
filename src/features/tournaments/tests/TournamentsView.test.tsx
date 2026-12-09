import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { TournamentsView } from "../components/TournamentsView";
import navigationReducer from "../../../store/slices/navigationSlice";
import { sportService } from "../../../services/sportService";
import {
  tournamentService,
  type MatchLineupResponse,
  type MatchWithDetailsResponse,
  type TournamentResponse,
} from "../../../services/tournamentService";
import { userMatchService } from "../../../services/userMatchService";
import {
  userService,
  type CurrentUserResponse,
} from "../../../services/userService";
import {
  checkUnfinishedMatch,
  deleteLocalMatchEntitiesForUser,
} from "../../../services/hydrationService";
import { ApiError, apiClient } from "../../../api/client";
import { db, type TrackedMatch } from "../../../db/ttaDatabase";
import {
  TRACKING_FORBIDDEN_ERROR,
  UNFINISHED_MATCH_NOTICE,
} from "../utils/trackingHelpers";

interface MockUser {
  email: string;
  sub: string;
}

const ORGANIZER: MockUser = {
  email: "organizer@tta.com",
  sub: "auth0|organizer",
};
const VIEWER: MockUser = { email: "viewer@tta.com", sub: "auth0|viewer" };
const GLOBAL_ADMIN: MockUser = { email: "admin@tta.com", sub: "auth0|admin" };
const GLOBAL_ADMIN_SUBS: ReadonlySet<string> = new Set([GLOBAL_ADMIN.sub]);

const UNFINISHED_NOTICE_LABEL = "Unfinished match notice";
const UNFINISHED_BLOCK_REASON =
  "Unavailable while an unfinished match session exists.";

let mockUser: MockUser = ORGANIZER;

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    get user() {
      return mockUser;
    },
  }),
}));

vi.mock("../../../api/client", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    apiClient: {
      get: vi.fn(),
      post: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock("../../../services/userService", () => ({
  userService: {
    getCurrentUser: vi.fn(),
  },
}));

vi.mock("../../../services/sportService", () => ({
  sportService: {
    getSports: vi.fn(),
    getSportConfigurations: vi.fn(),
  },
}));

vi.mock("../../../services/tournamentService", () => ({
  tournamentService: {
    getTournaments: vi.fn(),
    getTournamentTeams: vi.fn(),
    getTournamentMatches: vi.fn(),
    getTeamRoster: vi.fn(),
    getMatchLineup: vi.fn(),
  },
}));

vi.mock("../../../services/userMatchService", () => ({
  userMatchService: {
    catchMatch: vi.fn(),
  },
}));

vi.mock("../../../services/hydrationService", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    checkUnfinishedMatch: vi.fn(),
    deleteLocalMatchEntitiesForUser: vi.fn(),
  };
});

const sports = [
  {
    id: "sport-wp",
    name: "Water Polo",
    shortName: "WP",
    defaultConfigId: "config-wp",
  },
  {
    id: "sport-bb",
    name: "Basketball",
    shortName: "BB",
    defaultConfigId: "config-bb",
  },
];

const tournaments: TournamentResponse[] = [
  {
    id: "t-1",
    name: "Super League",
    sportId: "sport-wp",
    configurationId: "config-wp",
    ownerId: "auth0|organizer",
    startDate: "2026-03-01T00:00:00Z",
    endDate: "2026-03-05T00:00:00Z",
  },
  {
    id: "t-2",
    name: "Winter Cup",
    sportId: "sport-wp",
    configurationId: "config-wp",
    ownerId: "auth0|someone-else",
    startDate: "2026-12-01T00:00:00Z",
  },
];

const matches: MatchWithDetailsResponse[] = [
  {
    id: "m-1",
    tournamentId: "t-1",
    matchNumber: "1",
    homeTeamId: "team-a",
    homeTeamName: "Dynamo",
    guestTeamId: "team-b",
    guestTeamName: "Shark",
    venue: "Olympic Pool",
    scheduledAt: "2026-03-01T18:30:00Z",
    homeScore: null,
    guestScore: null,
  },
  {
    id: "m-2",
    tournamentId: "t-1",
    matchNumber: "2",
    homeTeamId: "team-b",
    homeTeamName: "Shark",
    guestTeamId: "team-a",
    guestTeamName: "Dynamo",
    venue: "City Arena",
    scheduledAt: "2026-03-02T18:30:00Z",
    homeScore: 10,
    guestScore: 8,
  },
];

const teams = [
  { id: "team-a", name: "Dynamo" },
  { id: "team-b", name: "Shark" },
];

const roster = [
  {
    id: "r-3",
    firstName: "Oleh",
    lastName: "Zub",
    number: 7,
    positionName: "Centre",
  },
  {
    id: "r-1",
    firstName: "Ivan",
    lastName: "Koval",
    number: 1,
    positionName: "Goalkeeper",
  },
  {
    id: "r-2",
    firstName: "Petro",
    lastName: "Bilyi",
    number: 7,
    positionName: "Wing",
  },
];

const homeLineup: MatchLineupResponse[] = [
  {
    id: "l-2",
    teamId: "team-a",
    firstName: "Andrii",
    lastName: "Melnyk",
    number: 5,
    positionName: "Wing",
  },
  {
    id: "l-1",
    teamId: "team-a",
    firstName: "Ivan",
    lastName: "Koval",
    number: 1,
    positionName: "Goalkeeper",
  },
];

const guestLineup: MatchLineupResponse[] = [
  {
    id: "l-3",
    teamId: "team-b",
    firstName: "Maksym",
    lastName: "Shevchuk",
    number: 3,
    positionName: "Driver",
  },
];

const sportConfigurations = [
  {
    id: "config-wp",
    sportId: "sport-wp",
    usesCleanTime: true,
    periodsCount: 4,
    periodDurationMinutes: 8,
    fieldSize: "30x20",
    rosterLimit: 15,
    lineupLimit: 13,
    activePlayersLimit: 7,
    maxPersonalFouls: 3,
  },
];

const buildLocalMatch = (overrides: Partial<TrackedMatch>): TrackedMatch => ({
  id: "m-local",
  tournamentId: "t-1",
  homeTeamId: "team-a",
  guestTeamId: "team-b",
  scheduledAt: "2026-03-01T18:30:00Z",
  matchNumber: "1",
  venue: null,
  temperature: null,
  homeScore: null,
  guestScore: null,
  createdAt: "2026-02-01T00:00:00Z",
  ...overrides,
});

const buildCurrentUser = (sub: string): CurrentUserResponse => ({
  id: sub,
  email: `${sub.replace("auth0|", "")}@tta.com`,
  displayName: sub,
  isGlobalAdmin: GLOBAL_ADMIN_SUBS.has(sub),
});

const mockLineups = (
  home: MatchLineupResponse[],
  guest: MatchLineupResponse[],
) => {
  vi.mocked(tournamentService.getMatchLineup).mockImplementation(
    (_matchId: string, teamId: string) =>
      Promise.resolve(teamId === "team-a" ? home : guest),
  );
};

const renderView = (onStart = vi.fn().mockResolvedValue(undefined)) => {
  const store = configureStore({
    reducer: { navigation: navigationReducer },
    preloadedState: { navigation: { currentView: "TOURNAMENTS" as const } },
  });

  // A fresh element per render so React re-renders after the mocked user changes.
  const buildUi = () => (
    <Provider store={store}>
      <TournamentsView onStartTournamentMatch={onStart} />
    </Provider>
  );
  const view = render(buildUi());

  return { store, onStart, rerender: () => view.rerender(buildUi()) };
};

const openTournament = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return await screen.findByRole("button", { name: /Match #1/ });
};

const expandFirstMatchOf = async (tournamentName: RegExp) => {
  fireEvent.click(await openTournament(tournamentName));
  return await screen.findByRole("region", { name: "Home Lineup: Dynamo" });
};

const openSuperLeague = () => openTournament(/Super League/);

const expandFirstMatch = () => expandFirstMatchOf(/Super League/);

const queryTrackButtons = () =>
  screen.queryAllByRole("button", { name: /^Track / });

/**
 * Lets already-resolved mocked requests (role and unfinished match checks) settle,
 * so assertions about absent UI are not satisfied merely by pending state.
 */
const flushPendingUpdates = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      }),
  );

describe("TournamentsView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = ORGANIZER;
    vi.mocked(userService.getCurrentUser).mockImplementation(() =>
      Promise.resolve(buildCurrentUser(mockUser.sub)),
    );
    vi.mocked(sportService.getSports).mockResolvedValue(sports);
    vi.mocked(sportService.getSportConfigurations).mockResolvedValue(
      sportConfigurations,
    );
    vi.mocked(tournamentService.getTournaments).mockResolvedValue(tournaments);
    vi.mocked(tournamentService.getTournamentMatches).mockResolvedValue(
      matches,
    );
    vi.mocked(tournamentService.getTournamentTeams).mockResolvedValue(teams);
    vi.mocked(tournamentService.getTeamRoster).mockResolvedValue(roster);
    mockLineups(homeLineup, guestLineup);
    vi.mocked(userMatchService.catchMatch).mockResolvedValue(undefined);
    vi.mocked(checkUnfinishedMatch).mockResolvedValue(null);
    vi.mocked(deleteLocalMatchEntitiesForUser).mockResolvedValue(undefined);
  });

  describe("tournaments list", () => {
    it("should show a loading state and then the tournaments with sport names and dates", async () => {
      renderView();

      expect(screen.getByRole("status")).toHaveTextContent(
        "Loading tournaments...",
      );

      const superLeague = await screen.findByRole("button", {
        name: /Super League/,
      });
      expect(within(superLeague).getByText("Water Polo")).toBeInTheDocument();
      expect(
        within(superLeague).getByText("Mar 1, 2026 – Mar 5, 2026"),
      ).toBeInTheDocument();
      expect(tournamentService.getTournaments).toHaveBeenCalledWith(
        undefined,
        false,
      );
    });

    it("should show an empty state when no tournaments exist", async () => {
      vi.mocked(tournamentService.getTournaments).mockResolvedValueOnce([]);
      renderView();

      expect(
        await screen.findByText("No tournaments found."),
      ).toBeInTheDocument();
    });

    it("should show an error and reload tournaments on Retry", async () => {
      vi.mocked(tournamentService.getTournaments).mockRejectedValueOnce(
        new Error("Server unavailable"),
      );
      renderView();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Server unavailable");

      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

      expect(
        await screen.findByRole("button", { name: /Super League/ }),
      ).toBeInTheDocument();
      expect(tournamentService.getTournaments).toHaveBeenCalledTimes(2);
    });

    it("should query tournaments for the selected sport discipline", async () => {
      renderView();
      const select = await screen.findByRole("combobox", {
        name: /Sport discipline/i,
      });
      await screen.findByRole("option", { name: "Basketball" });

      fireEvent.change(select, { target: { value: "sport-bb" } });

      await waitFor(() => {
        expect(tournamentService.getTournaments).toHaveBeenLastCalledWith(
          "sport-bb",
          false,
        );
      });
    });

    it("should show the Organizer badge only for tournaments owned by the user", async () => {
      renderView();

      const owned = await screen.findByRole("button", { name: /Super League/ });
      const foreign = screen.getByRole("button", { name: /Winter Cup/ });

      expect(within(owned).getByText("Organizer")).toBeInTheDocument();
      expect(within(foreign).queryByText("Organizer")).toBeNull();
    });

    it("should hide the Organizer badge when the user does not own any tournament", async () => {
      mockUser = { email: "viewer@tta.com", sub: "auth0|viewer" };
      renderView();

      await screen.findByRole("button", { name: /Super League/ });
      expect(screen.queryByText("Organizer")).toBeNull();
    });

    it("should keep tournaments usable and recover when the sports catalog fails", async () => {
      vi.mocked(sportService.getSports)
        .mockRejectedValueOnce(new Error("Sports unavailable"))
        .mockResolvedValueOnce(sports);
      renderView();

      const superLeague = await screen.findByRole("button", {
        name: /Super League/,
      });
      expect(
        within(superLeague).getByText("Unknown Sport"),
      ).toBeInTheDocument();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Sports unavailable");
      expect(screen.queryByRole("option", { name: "Water Polo" })).toBeNull();

      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

      expect(
        await screen.findByRole("option", { name: "Water Polo" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        within(screen.getByRole("button", { name: /Super League/ })).getByText(
          "Water Polo",
        ),
      ).toBeInTheDocument();
      expect(sportService.getSports).toHaveBeenCalledTimes(2);
      expect(tournamentService.getTournaments).toHaveBeenCalledTimes(1);
    });

    it("should navigate back to the Hub", async () => {
      const { store } = renderView();

      fireEvent.click(
        await screen.findByRole("button", { name: "Back to Menu" }),
      );

      expect(store.getState().navigation.currentView).toBe("HUB");
    });
  });

  describe("tournament details", () => {
    it("should open details with the Matches tab selected and list match summaries", async () => {
      renderView();
      await openSuperLeague();

      expect(
        screen.getByRole("heading", { name: "Super League" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Organizer")).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Matches" })).toHaveAttribute(
        "aria-selected",
        "true",
      );

      const firstMatch = screen.getByRole("button", { name: /Match #1/ });
      expect(firstMatch).toHaveTextContent("Olympic Pool");
      expect(firstMatch).toHaveTextContent("Dynamo vs Shark");
      expect(firstMatch).toHaveTextContent("Scheduled");
      expect(
        screen.getByRole("button", { name: /Match #2/ }),
      ).toHaveTextContent("10 : 8");
      expect(tournamentService.getTournamentMatches).toHaveBeenCalledWith(
        "t-1",
      );
      expect(tournamentService.getTournamentTeams).toHaveBeenCalledWith("t-1");
    });

    it("should return to the tournaments list", async () => {
      renderView();
      await openSuperLeague();

      fireEvent.click(
        screen.getByRole("button", { name: "Back to Tournaments" }),
      );

      expect(
        await screen.findByRole("button", { name: /Winter Cup/ }),
      ).toBeInTheDocument();
    });

    it("should switch to Teams & Rosters and show a roster sorted by cap number", async () => {
      renderView();
      await openSuperLeague();

      const teamsTab = screen.getByRole("tab", { name: "Teams & Rosters" });
      fireEvent.click(teamsTab);
      expect(teamsTab).toHaveAttribute("aria-selected", "true");

      const dynamo = screen.getByRole("button", { name: "Dynamo" });
      fireEvent.click(dynamo);
      expect(dynamo).toHaveAttribute("aria-expanded", "true");

      const rosterList = await screen.findByRole("list", {
        name: "Dynamo roster",
      });
      const rows = within(rosterList).getAllByRole("listitem");
      expect(rows.map((row) => row.textContent)).toEqual([
        "#1Ivan KovalGoalkeeper",
        "#7Petro BilyiWing",
        "#7Oleh ZubCentre",
      ]);
      expect(tournamentService.getTeamRoster).toHaveBeenCalledWith(
        "t-1",
        "team-a",
      );
    });

    it("should load roster lazily only once per team", async () => {
      renderView();
      await openSuperLeague();
      fireEvent.click(screen.getByRole("tab", { name: "Teams & Rosters" }));

      const dynamo = screen.getByRole("button", { name: "Dynamo" });
      fireEvent.click(dynamo);
      await screen.findByRole("list", { name: "Dynamo roster" });
      fireEvent.click(dynamo);
      fireEvent.click(dynamo);
      await screen.findByRole("list", { name: "Dynamo roster" });

      expect(tournamentService.getTeamRoster).toHaveBeenCalledTimes(1);
    });

    it("should support ARIA tabs keyboard navigation with a roving tabIndex", async () => {
      renderView();
      await openSuperLeague();

      const matchesTab = screen.getByRole("tab", { name: "Matches" });
      const teamsTab = screen.getByRole("tab", { name: "Teams & Rosters" });
      expect(matchesTab).toHaveAttribute("tabIndex", "0");
      expect(teamsTab).toHaveAttribute("tabIndex", "-1");

      matchesTab.focus();
      fireEvent.keyDown(matchesTab, { key: "ArrowRight" });

      expect(teamsTab).toHaveFocus();
      expect(teamsTab).toHaveAttribute("aria-selected", "true");
      expect(teamsTab).toHaveAttribute("tabIndex", "0");
      expect(matchesTab).toHaveAttribute("tabIndex", "-1");
      expect(
        screen.getByRole("list", { name: "Tournament teams" }),
      ).toBeInTheDocument();

      fireEvent.keyDown(teamsTab, { key: "ArrowRight" });
      expect(matchesTab).toHaveFocus();
      expect(matchesTab).toHaveAttribute("aria-selected", "true");

      fireEvent.keyDown(matchesTab, { key: "ArrowLeft" });
      expect(teamsTab).toHaveFocus();
      expect(teamsTab).toHaveAttribute("aria-selected", "true");

      fireEvent.keyDown(teamsTab, { key: "Home" });
      expect(matchesTab).toHaveFocus();
      fireEvent.keyDown(matchesTab, { key: "End" });
      expect(teamsTab).toHaveFocus();

      // Enter and Space are left to native button activation (not prevented).
      expect(fireEvent.keyDown(teamsTab, { key: "Enter" })).toBe(true);
      expect(fireEvent.keyDown(teamsTab, { key: " " })).toBe(true);

      fireEvent.click(matchesTab);
      expect(matchesTab).toHaveAttribute("aria-selected", "true");
      expect(matchesTab).toHaveAttribute("tabIndex", "0");
    });

    it("should expand a match and show Home and Guest lineups", async () => {
      renderView();
      const home = await expandFirstMatch();
      const guest = screen.getByRole("region", { name: "Guest Lineup: Shark" });

      const homeRows = within(home).getAllByRole("listitem");
      expect(homeRows.map((row) => row.textContent)).toEqual([
        "#1Ivan KovalGoalkeeper",
        "#5Andrii MelnykWing",
      ]);
      expect(within(guest).getByText("Maksym Shevchuk")).toBeInTheDocument();
      expect(tournamentService.getMatchLineup).toHaveBeenCalledWith(
        "m-1",
        "team-a",
      );
      expect(tournamentService.getMatchLineup).toHaveBeenCalledWith(
        "m-1",
        "team-b",
      );
      expect(
        screen.getByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
      expect(screen.getByRole("button", { name: "Track Shark" })).toBeEnabled();
    });
  });

  describe("starting TTA tracking", () => {
    it.each([
      { teamName: "Dynamo", teamId: "team-a" },
      { teamName: "Shark", teamId: "team-b" },
    ])(
      "should link and start tracking for $teamName",
      async ({ teamName, teamId }) => {
        const { onStart } = renderView();
        await expandFirstMatch();

        fireEvent.click(
          screen.getByRole("button", { name: `Track ${teamName}` }),
        );

        await waitFor(() => {
          expect(onStart).toHaveBeenCalledWith(
            "m-1",
            "sport-wp",
            "config-wp",
            7,
            teamId,
            3,
          );
        });
        expect(sportService.getSportConfigurations).toHaveBeenCalledWith(
          "sport-wp",
        );
        expect(userMatchService.catchMatch).toHaveBeenCalledWith("m-1", teamId);
        expect(
          vi.mocked(userMatchService.catchMatch).mock.invocationCallOrder[0],
        ).toBeLessThan(onStart.mock.invocationCallOrder[0]);
        expect(deleteLocalMatchEntitiesForUser).not.toHaveBeenCalled();
      },
    );

    it("should block tracking with a notice when an unfinished local match exists", async () => {
      vi.mocked(checkUnfinishedMatch).mockResolvedValue(
        buildLocalMatch({ id: "m-draft", userId: "auth0|organizer" }),
      );
      const { onStart } = renderView();

      expect(
        await screen.findByRole("region", { name: "Unfinished match notice" }),
      ).toHaveTextContent(/Resume or discard it from the Hub/);

      await expandFirstMatch();
      const trackDynamo = screen.getByRole("button", { name: "Track Dynamo" });

      expect(trackDynamo).toBeDisabled();
      expect(trackDynamo).toHaveAccessibleDescription(
        "Unavailable while an unfinished match session exists.",
      );
      expect(checkUnfinishedMatch).toHaveBeenCalledWith("auth0|organizer");

      fireEvent.click(trackDynamo);
      expect(userMatchService.catchMatch).not.toHaveBeenCalled();
      expect(onStart).not.toHaveBeenCalled();
    });

    it("should disable tracking for a team with an empty lineup", async () => {
      mockLineups(homeLineup, []);
      renderView();
      await expandFirstMatch();

      const trackShark = screen.getByRole("button", { name: "Track Shark" });
      expect(trackShark).toBeDisabled();
      expect(trackShark).toHaveAccessibleDescription(
        "No lineup submitted for Shark yet.",
      );
      expect(
        screen.getByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
    });

    it("should clean up only local data and never delete the remote match when activation fails", async () => {
      const onStart = vi
        .fn()
        .mockRejectedValue(new Error("Hydration failed: network error"));
      renderView(onStart);
      await expandFirstMatch();

      fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Hydration failed: network error");
      expect(deleteLocalMatchEntitiesForUser).toHaveBeenCalledWith(
        "m-1",
        "auth0|organizer",
      );
      expect(apiClient.delete).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
    });

    it("should keep a pre-existing local match record untouched when activation fails", async () => {
      await db.matches.put(
        buildLocalMatch({
          id: "m-1",
          userId: "auth0|organizer",
          homeScore: 10,
          guestScore: 8,
        }),
      );
      try {
        const onStart = vi
          .fn()
          .mockRejectedValue(new Error("Hydration failed"));
        renderView(onStart);
        await expandFirstMatch();

        fireEvent.click(screen.getByRole("button", { name: "Track Shark" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Hydration failed",
        );
        expect(deleteLocalMatchEntitiesForUser).not.toHaveBeenCalled();
        expect(apiClient.delete).not.toHaveBeenCalled();
      } finally {
        await db.matches.delete("m-1");
      }
    });

    it("should abort before linking when the account changes during the local record lookup", async () => {
      let resolveLookup!: (value: undefined) => void;
      const pendingLookup = new Promise<undefined>((resolve) => {
        resolveLookup = resolve;
      });
      const getSpy = vi
        .spyOn(db.matches, "get")
        .mockReturnValueOnce(
          pendingLookup as unknown as ReturnType<typeof db.matches.get>,
        );

      try {
        const { onStart, rerender } = renderView();
        await expandFirstMatch();

        fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));
        await waitFor(() => {
          expect(getSpy).toHaveBeenCalledWith("m-1");
        });

        // Switch to a global admin so tracking actions remain available to the new account.
        mockUser = GLOBAL_ADMIN;
        rerender();
        resolveLookup(undefined);

        await waitFor(() => {
          expect(
            screen.getByRole("button", { name: "Track Dynamo" }),
          ).toBeEnabled();
        });
        expect(userMatchService.catchMatch).not.toHaveBeenCalled();
        expect(onStart).not.toHaveBeenCalled();
        expect(deleteLocalMatchEntitiesForUser).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).toBeNull();
      } finally {
        getSpy.mockRestore();
      }
    });

    it("should not link or start tracking when the configuration has an invalid active players limit", async () => {
      vi.mocked(sportService.getSportConfigurations).mockResolvedValueOnce([
        { ...sportConfigurations[0], activePlayersLimit: 0 },
      ]);
      const { onStart } = renderView();
      await expandFirstMatch();

      fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Tournament sport configuration is missing a valid active players limit.",
      );
      expect(userMatchService.catchMatch).not.toHaveBeenCalled();
      expect(onStart).not.toHaveBeenCalled();
      expect(deleteLocalMatchEntitiesForUser).not.toHaveBeenCalled();
    });

    it("should show the in-progress state and block concurrent launches", async () => {
      let resolveStart!: () => void;
      const startPromise = new Promise<void>((resolve) => {
        resolveStart = resolve;
      });
      const onStart = vi.fn(() => startPromise);
      renderView(onStart);
      await expandFirstMatch();

      fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

      const progress = await screen.findByRole("button", {
        name: "Starting tracking...",
      });
      expect(progress).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Track Shark" }),
      ).toBeDisabled();

      await waitFor(() => {
        expect(onStart).toHaveBeenCalledTimes(1);
      });
      resolveStart();
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Track Dynamo" }),
        ).toBeEnabled();
      });
      expect(onStart).toHaveBeenCalledTimes(1);
    });
  });

  describe("tracking access control", () => {
    it("should let a regular user browse tournaments, matches, lineups and rosters without tracking actions or notices", async () => {
      mockUser = VIEWER;
      vi.mocked(checkUnfinishedMatch).mockResolvedValue(
        buildLocalMatch({ id: "m-draft", userId: VIEWER.sub }),
      );
      renderView();

      await screen.findByRole("button", { name: /Super League/ });
      await waitFor(() => {
        expect(checkUnfinishedMatch).toHaveBeenCalledWith(VIEWER.sub);
        expect(userService.getCurrentUser).toHaveBeenCalled();
      });
      await flushPendingUpdates();

      expect(
        screen.getByRole("button", { name: /Winter Cup/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toBeNull();

      const home = await expandFirstMatch();
      const guest = screen.getByRole("region", { name: "Guest Lineup: Shark" });

      expect(
        screen.getByRole("heading", { name: "Super League" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Match #2/ }),
      ).toHaveTextContent("10 : 8");
      expect(within(home).getByText("Ivan Koval")).toBeInTheDocument();
      expect(within(guest).getByText("Maksym Shevchuk")).toBeInTheDocument();
      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText(UNFINISHED_BLOCK_REASON)).toBeNull();
      expect(
        screen.queryByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toBeNull();
      expect(screen.queryByText("Organizer")).toBeNull();
      expect(screen.queryByText("Admin")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: "Teams & Rosters" }));
      fireEvent.click(screen.getByRole("button", { name: "Dynamo" }));
      const rosterList = await screen.findByRole("list", {
        name: "Dynamo roster",
      });
      expect(within(rosterList).getAllByRole("listitem")).toHaveLength(3);
      expect(userMatchService.catchMatch).not.toHaveBeenCalled();
    });

    it("should show the Organizer badge, the unfinished match notice and track buttons to the organizer", async () => {
      vi.mocked(checkUnfinishedMatch).mockResolvedValue(
        buildLocalMatch({ id: "m-draft", userId: ORGANIZER.sub }),
      );
      renderView();

      expect(
        await screen.findByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toHaveTextContent(UNFINISHED_MATCH_NOTICE);

      await expandFirstMatch();

      expect(screen.getByText("Organizer")).toBeInTheDocument();
      expect(screen.queryByText("Admin")).toBeNull();
      expect(
        screen.getByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toHaveTextContent(UNFINISHED_MATCH_NOTICE);
      expect(
        screen.getByRole("button", { name: "Track Dynamo" }),
      ).toBeDisabled();
      expect(screen.getByRole("button", { name: "Track Shark" })).toBeDisabled();
    });

    it("should let the organizer start tracking but not on a tournament owned by someone else", async () => {
      const { onStart } = renderView();
      await expandFirstMatch();

      expect(screen.getByText("Organizer")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

      await waitFor(() => {
        expect(onStart).toHaveBeenCalledWith(
          "m-1",
          "sport-wp",
          "config-wp",
          7,
          "team-a",
          3,
        );
      });
      expect(userMatchService.catchMatch).toHaveBeenCalledWith(
        "m-1",
        "team-a",
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Back to Tournaments" }),
      );
      await expandFirstMatchOf(/Winter Cup/);

      expect(
        screen.getByRole("heading", { name: "Winter Cup" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Organizer")).toBeNull();
      expect(queryTrackButtons()).toHaveLength(0);
    });

    it("should show the Admin badge and let a global admin track another organizer's tournament", async () => {
      mockUser = GLOBAL_ADMIN;
      const { onStart } = renderView();
      await expandFirstMatch();

      expect(await screen.findByText("Admin")).toBeInTheDocument();
      expect(screen.queryByText("Organizer")).toBeNull();

      fireEvent.click(
        await screen.findByRole("button", { name: "Track Shark" }),
      );

      await waitFor(() => {
        expect(onStart).toHaveBeenCalledWith(
          "m-1",
          "sport-wp",
          "config-wp",
          7,
          "team-b",
          3,
        );
      });
      expect(userMatchService.catchMatch).toHaveBeenCalledWith(
        "m-1",
        "team-b",
      );
      expect(userService.getCurrentUser).toHaveBeenCalledWith(
        expect.any(AbortSignal),
      );
    });

    it("should show the unfinished match notice to a global admin who organizes no tournament", async () => {
      mockUser = GLOBAL_ADMIN;
      vi.mocked(checkUnfinishedMatch).mockResolvedValue(
        buildLocalMatch({ id: "m-draft", userId: GLOBAL_ADMIN.sub }),
      );
      renderView();

      expect(
        await screen.findByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toBeInTheDocument();

      await expandFirstMatch();

      expect(
        screen.getByRole("region", { name: UNFINISHED_NOTICE_LABEL }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole("button", { name: "Track Dynamo" }),
      ).toHaveAccessibleDescription(UNFINISHED_BLOCK_REASON);
    });

    it("should fail closed when /users/me fails while keeping browsing and organizer access", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      vi.mocked(userService.getCurrentUser).mockRejectedValue(
        new Error("Users service unavailable"),
      );

      try {
        renderView();
        await expandFirstMatch();

        await waitFor(() => {
          expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining("Failed to resolve the current user role"),
            expect.any(Error),
          );
        });
        expect(screen.getByText("Organizer")).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: "Track Dynamo" }),
        ).toBeEnabled();
        expect(screen.queryByRole("alert")).toBeNull();

        fireEvent.click(
          screen.getByRole("button", { name: "Back to Tournaments" }),
        );
        const home = await expandFirstMatchOf(/Winter Cup/);

        expect(within(home).getByText("Ivan Koval")).toBeInTheDocument();
        expect(queryTrackButtons()).toHaveLength(0);
        expect(screen.queryByText("Admin")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("should fail closed for a regular user when /users/me fails without blocking browsing", async () => {
      mockUser = VIEWER;
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      vi.mocked(userService.getCurrentUser).mockRejectedValue(
        new Error("Users service unavailable"),
      );

      try {
        renderView();
        const home = await expandFirstMatch();

        await waitFor(() => {
          expect(warnSpy).toHaveBeenCalled();
        });
        expect(within(home).getByText("Ivan Koval")).toBeInTheDocument();
        expect(queryTrackButtons()).toHaveLength(0);
        expect(screen.queryByRole("alert")).toBeNull();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("should clear admin status immediately when the account switches to a regular user", async () => {
      mockUser = GLOBAL_ADMIN;
      let resolveViewerRole!: (user: CurrentUserResponse) => void;
      vi.mocked(userService.getCurrentUser).mockImplementation(() =>
        mockUser.sub === VIEWER.sub
          ? new Promise<CurrentUserResponse>((resolve) => {
              resolveViewerRole = resolve;
            })
          : Promise.resolve(buildCurrentUser(mockUser.sub)),
      );
      const { rerender } = renderView();
      await expandFirstMatch();

      expect(
        await screen.findByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
      expect(screen.getByText("Admin")).toBeInTheDocument();

      mockUser = VIEWER;
      rerender();

      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText("Admin")).toBeNull();
      expect(
        screen.getByRole("region", { name: "Home Lineup: Dynamo" }),
      ).toBeInTheDocument();

      const [adminSignal] = vi.mocked(userService.getCurrentUser).mock
        .calls[0];
      expect(adminSignal?.aborted).toBe(true);

      await act(async () => {
        resolveViewerRole(buildCurrentUser(VIEWER.sub));
        await Promise.resolve();
      });

      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText("Admin")).toBeNull();
    });

    it("should ignore a late admin response that arrives after the account switched", async () => {
      mockUser = GLOBAL_ADMIN;
      let resolveAdminRole!: (user: CurrentUserResponse) => void;
      vi.mocked(userService.getCurrentUser).mockImplementation(() =>
        mockUser.sub === GLOBAL_ADMIN.sub
          ? new Promise<CurrentUserResponse>((resolve) => {
              resolveAdminRole = resolve;
            })
          : Promise.resolve(buildCurrentUser(mockUser.sub)),
      );
      const { rerender } = renderView();
      await screen.findByRole("button", { name: /Super League/ });

      mockUser = VIEWER;
      rerender();
      await act(async () => {
        resolveAdminRole(buildCurrentUser(GLOBAL_ADMIN.sub));
        await Promise.resolve();
      });
      await flushPendingUpdates();

      await expandFirstMatch();

      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText("Admin")).toBeNull();
    });

    it("should stay fail-closed after an A -> B -> A switch until the returning admin's new lookup settles", async () => {
      mockUser = GLOBAL_ADMIN;
      let adminLookups = 0;
      let resolveReturningAdminRole!: (user: CurrentUserResponse) => void;
      vi.mocked(userService.getCurrentUser).mockImplementation(() => {
        if (mockUser.sub === VIEWER.sub) {
          // B's lookup never settles, so the switch back to A happens first.
          return new Promise<CurrentUserResponse>(() => undefined);
        }
        adminLookups += 1;
        if (adminLookups === 1) {
          return Promise.resolve(buildCurrentUser(GLOBAL_ADMIN.sub));
        }
        return new Promise<CurrentUserResponse>((resolve) => {
          resolveReturningAdminRole = resolve;
        });
      });
      const { rerender } = renderView();
      await expandFirstMatch();

      expect(
        await screen.findByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
      expect(screen.getByText("Admin")).toBeInTheDocument();

      mockUser = VIEWER;
      rerender();
      expect(queryTrackButtons()).toHaveLength(0);

      mockUser = GLOBAL_ADMIN;
      rerender();

      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText("Admin")).toBeNull();
      await waitFor(() => {
        expect(userService.getCurrentUser).toHaveBeenCalledTimes(3);
      });
      await flushPendingUpdates();
      expect(queryTrackButtons()).toHaveLength(0);
      expect(screen.queryByText("Admin")).toBeNull();

      await act(async () => {
        resolveReturningAdminRole(buildCurrentUser(GLOBAL_ADMIN.sub));
        await Promise.resolve();
      });

      expect(
        await screen.findByRole("button", { name: "Track Dynamo" }),
      ).toBeEnabled();
      expect(screen.getByText("Admin")).toBeInTheDocument();

      // Re-rendering without a subject change keeps the settled admin result.
      rerender();
      expect(screen.getByRole("button", { name: "Track Dynamo" })).toBeEnabled();
      expect(screen.getByText("Admin")).toBeInTheDocument();
      expect(userService.getCurrentUser).toHaveBeenCalledTimes(3);
    });

    it("should show a permission error when the backend rejects tracking with 403", async () => {
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      vi.mocked(userMatchService.catchMatch).mockRejectedValueOnce(
        new ApiError("Forbidden", 403),
      );

      try {
        const { onStart } = renderView();
        await expandFirstMatch();

        fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
          TRACKING_FORBIDDEN_ERROR,
        );
        expect(onStart).not.toHaveBeenCalled();
        expect(deleteLocalMatchEntitiesForUser).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });

    it("should keep the backend message for non-403 link failures", async () => {
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      vi.mocked(userMatchService.catchMatch).mockRejectedValueOnce(
        new ApiError("Match is already tracked by this team.", 409),
      );

      try {
        renderView();
        await expandFirstMatch();

        fireEvent.click(screen.getByRole("button", { name: "Track Dynamo" }));

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(
          "Match is already tracked by this team.",
        );
        expect(alert).not.toHaveTextContent(TRACKING_FORBIDDEN_ERROR);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});
