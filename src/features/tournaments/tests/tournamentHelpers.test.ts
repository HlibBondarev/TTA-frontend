import { describe, it, expect } from "vitest";
import {
  canTrackAnyTournament,
  canTrackTournamentMatches,
  formatMatchNumber,
  formatMatchSchedule,
  formatMatchScore,
  formatPlayerName,
  formatTournamentDateRange,
  getErrorMessage,
  getTeamLabel,
  hasFinalScore,
  isStaleOperationError,
  isTournamentOrganizer,
  isValidActivePlayersLimit,
  resolveSportName,
  SCHEDULED_LABEL,
  sortPlayersByNumber,
  UNKNOWN_PLAYER_LABEL,
  UNKNOWN_SPORT_LABEL,
} from "../utils/tournamentHelpers";

describe("tournamentHelpers", () => {
  describe("isTournamentOrganizer", () => {
    it("should return true when the user sub equals the tournament owner id", () => {
      expect(
        isTournamentOrganizer({ ownerId: "auth0|owner" }, "auth0|owner"),
      ).toBe(true);
    });

    it("should compare trimmed values", () => {
      expect(
        isTournamentOrganizer({ ownerId: " auth0|owner " }, "auth0|owner  "),
      ).toBe(true);
    });

    it("should return false when the user sub does not match the owner id", () => {
      expect(
        isTournamentOrganizer({ ownerId: "auth0|owner" }, "auth0|other"),
      ).toBe(false);
    });

    it.each([
      { ownerId: null, sub: "auth0|owner" },
      { ownerId: undefined, sub: "auth0|owner" },
      { ownerId: "   ", sub: "   " },
      { ownerId: "auth0|owner", sub: null },
      { ownerId: "auth0|owner", sub: undefined },
      { ownerId: "", sub: "" },
    ])(
      "should return false for missing or blank identifiers (owner: $ownerId, sub: $sub)",
      ({ ownerId, sub }) => {
        expect(isTournamentOrganizer({ ownerId }, sub)).toBe(false);
      },
    );
  });

  describe("canTrackTournamentMatches", () => {
    const tournament = { ownerId: "auth0|owner" };

    it("should allow the tournament organizer", () => {
      expect(canTrackTournamentMatches(tournament, "auth0|owner")).toBe(true);
      expect(canTrackTournamentMatches(tournament, "auth0|owner", false)).toBe(
        true,
      );
    });

    it("should allow a global admin who does not own the tournament", () => {
      expect(canTrackTournamentMatches(tournament, "auth0|admin", true)).toBe(
        true,
      );
    });

    it("should allow a user who is both the organizer and a global admin", () => {
      expect(canTrackTournamentMatches(tournament, "auth0|owner", true)).toBe(
        true,
      );
    });

    it("should deny a user who is neither the organizer nor a global admin", () => {
      expect(canTrackTournamentMatches(tournament, "auth0|viewer")).toBe(
        false,
      );
      expect(
        canTrackTournamentMatches(tournament, "auth0|viewer", false),
      ).toBe(false);
    });

    it.each([
      { ownerId: "auth0|owner", sub: undefined },
      { ownerId: "auth0|owner", sub: null },
      { ownerId: "auth0|owner", sub: "   " },
      { ownerId: undefined, sub: "auth0|owner" },
      { ownerId: null, sub: "auth0|owner" },
      { ownerId: "  ", sub: "  " },
    ])(
      "should deny non-admins with missing or blank identifiers (owner: $ownerId, sub: $sub)",
      ({ ownerId, sub }) => {
        expect(canTrackTournamentMatches({ ownerId }, sub)).toBe(false);
      },
    );

    it.each([
      { ownerId: "auth0|owner", sub: undefined },
      { ownerId: null, sub: "auth0|admin" },
      { ownerId: undefined, sub: null },
    ])(
      "should allow a global admin even with missing identifiers (owner: $ownerId, sub: $sub)",
      ({ ownerId, sub }) => {
        expect(canTrackTournamentMatches({ ownerId }, sub, true)).toBe(true);
      },
    );
  });

  describe("canTrackAnyTournament", () => {
    const tournaments = [
      { ownerId: "auth0|someone-else" },
      { ownerId: "auth0|owner" },
    ];

    it("should return true when the user organizes at least one tournament", () => {
      expect(canTrackAnyTournament(tournaments, "auth0|owner")).toBe(true);
    });

    it("should return true for a global admin regardless of ownership", () => {
      expect(canTrackAnyTournament(tournaments, "auth0|admin", true)).toBe(
        true,
      );
      expect(canTrackAnyTournament([], "auth0|admin", true)).toBe(true);
    });

    it("should return false for a regular user who organizes none of the tournaments", () => {
      expect(canTrackAnyTournament(tournaments, "auth0|viewer")).toBe(false);
      expect(canTrackAnyTournament([], "auth0|owner")).toBe(false);
      expect(canTrackAnyTournament(tournaments, undefined)).toBe(false);
    });
  });

  describe("sortPlayersByNumber", () => {
    it("should sort by cap number, put missing numbers last, and break ties by last name", () => {
      const players = [
        { number: 7, lastName: "Zeta" },
        { lastName: "NoCap" },
        { number: 1, lastName: "Keeper" },
        { number: 7, lastName: "Alpha" },
      ];

      const sorted = sortPlayersByNumber(players);

      expect(sorted.map((p) => p.lastName)).toEqual([
        "Keeper",
        "Alpha",
        "Zeta",
        "NoCap",
      ]);
    });

    it("should not mutate the original array", () => {
      const players = [{ number: 2 }, { number: 1 }];
      const snapshot = [...players];

      sortPlayersByNumber(players);

      expect(players).toEqual(snapshot);
    });
  });

  describe("formatTournamentDateRange", () => {
    it("should format a start and end date range in UTC", () => {
      expect(
        formatTournamentDateRange({
          startDate: "2026-03-01T00:00:00Z",
          endDate: "2026-03-05T00:00:00Z",
        }),
      ).toBe("Mar 1, 2026 – Mar 5, 2026");
    });

    it("should collapse same-day ranges into a single date", () => {
      expect(
        formatTournamentDateRange({
          startDate: "2026-03-01T00:00:00Z",
          endDate: "2026-03-01T20:00:00Z",
        }),
      ).toBe("Mar 1, 2026");
    });

    it("should render an open-ended range when the end date is missing", () => {
      expect(
        formatTournamentDateRange({
          startDate: "2026-03-01T00:00:00Z",
          endDate: null,
        }),
      ).toBe("From Mar 1, 2026");
    });

    it("should return a TBA label for missing or invalid start dates", () => {
      expect(formatTournamentDateRange({})).toBe("Dates TBA");
      expect(formatTournamentDateRange({ startDate: "not-a-date" })).toBe(
        "Dates TBA",
      );
    });
  });

  describe("formatMatchSchedule", () => {
    it("should format the scheduled date and 24-hour time", () => {
      expect(formatMatchSchedule("2026-03-01T18:30:00Z", "UTC")).toBe(
        "Mar 1, 2026, 18:30",
      );
    });

    it("should return a TBA label for missing or invalid dates", () => {
      expect(formatMatchSchedule(undefined)).toBe("Date TBA");
      expect(formatMatchSchedule("invalid")).toBe("Date TBA");
    });
  });

  describe("formatPlayerName", () => {
    it("should join trimmed first and last names", () => {
      expect(
        formatPlayerName({ firstName: " Ivan ", lastName: "Petrenko" }),
      ).toBe("Ivan Petrenko");
    });

    it("should handle partial and missing names", () => {
      expect(formatPlayerName({ lastName: "Petrenko" })).toBe("Petrenko");
      expect(formatPlayerName({ firstName: null, lastName: "  " })).toBe(
        UNKNOWN_PLAYER_LABEL,
      );
    });
  });

  describe("match score helpers", () => {
    it("should format finite scores", () => {
      expect(hasFinalScore({ homeScore: 10, guestScore: 8 })).toBe(true);
      expect(formatMatchScore({ homeScore: 10, guestScore: 8 })).toBe("10 : 8");
      expect(formatMatchScore({ homeScore: 0, guestScore: 0 })).toBe("0 : 0");
    });

    it.each([
      { homeScore: null, guestScore: null },
      { homeScore: 10, guestScore: null },
      { homeScore: undefined, guestScore: 3 },
      { homeScore: Number.NaN, guestScore: 3 },
    ])(
      "should return the Scheduled label when scores are incomplete ($homeScore : $guestScore)",
      (match) => {
        expect(hasFinalScore(match)).toBe(false);
        expect(formatMatchScore(match)).toBe(SCHEDULED_LABEL);
      },
    );
  });

  describe("label helpers", () => {
    it("should format match numbers", () => {
      expect(formatMatchNumber("1")).toBe("Match #1");
      expect(formatMatchNumber("  ")).toBe("Match");
      expect(formatMatchNumber(null)).toBe("Match");
    });

    it("should fall back to the provided team label", () => {
      expect(getTeamLabel(" Dynamo ", "Home Team")).toBe("Dynamo");
      expect(getTeamLabel(null, "Home Team")).toBe("Home Team");
    });

    it("should resolve sport names from the catalog", () => {
      const sports = [
        {
          id: "sport-1",
          name: "Water Polo",
          shortName: "WP",
          defaultConfigId: "c-1",
        },
      ];
      expect(resolveSportName(sports, "sport-1")).toBe("Water Polo");
      expect(resolveSportName(sports, "missing")).toBe(UNKNOWN_SPORT_LABEL);
    });
  });

  describe("validation and error helpers", () => {
    it("should accept only positive finite active players limits", () => {
      expect(isValidActivePlayersLimit(7)).toBe(true);
      expect(isValidActivePlayersLimit(0)).toBe(false);
      expect(isValidActivePlayersLimit(-1)).toBe(false);
      expect(isValidActivePlayersLimit(Number.POSITIVE_INFINITY)).toBe(false);
      expect(isValidActivePlayersLimit("7")).toBe(false);
    });

    it("should extract error messages with a fallback", () => {
      expect(getErrorMessage(new Error("Boom"), "Fallback")).toBe("Boom");
      expect(getErrorMessage(new Error("  "), "Fallback")).toBe("Fallback");
      expect(getErrorMessage("oops", "Fallback")).toBe("Fallback");
    });

    it("should detect stale account errors by name", () => {
      const staleUser = new Error("stale");
      staleUser.name = "StaleUserError";
      const staleOperation = new Error("stale");
      staleOperation.name = "StaleOperationError";

      expect(isStaleOperationError(staleUser)).toBe(true);
      expect(isStaleOperationError(staleOperation)).toBe(true);
      expect(isStaleOperationError(new Error("other"))).toBe(false);
      expect(isStaleOperationError("StaleUserError")).toBe(false);
    });
  });
});
