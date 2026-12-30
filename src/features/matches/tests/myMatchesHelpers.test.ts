import { describe, it, expect } from "vitest";
import type { MatchWithDetailsResponse } from "../../../services/userMatchService";
import {
  findRemainingTrackedTeamId,
  formatMatchDate,
  formatMatchMetadata,
  formatTrackedTeamLabel,
  getReportTeamContext,
  getTrackedTeamsForMatch,
  groupFinalizedMatches,
  removeTrackedTeamFromMatches,
  resolveErrorMessage,
  toCachedMatchRecord,
  type GroupedTrackedMatch,
} from "../utils/myMatchesHelpers";

const HOME_ID = "home-team-1";
const GUEST_ID = "guest-team-2";

const BASE_MATCH: Omit<GroupedTrackedMatch, "trackedTeamIds"> = {
  id: "match-1",
  tournamentId: "tourn-1",
  tournamentName: "Summer Cup",
  homeTeamId: HOME_ID,
  homeTeamName: "Dolphins",
  guestTeamId: GUEST_ID,
  guestTeamName: "Sharks",
  scheduledAt: "2026-08-25T15:00:00.000Z",
  matchNumber: "3",
  venue: "Pool 1",
  temperature: 25,
  homeScore: 8,
  guestScore: 6,
  createdAt: "2026-08-25T14:00:00.000Z",
};

const buildRow = (
  overrides: Partial<MatchWithDetailsResponse> = {},
): MatchWithDetailsResponse => ({
  ...BASE_MATCH,
  trackedTeamId: HOME_ID,
  ...overrides,
});

const buildGroupedMatch = (
  trackedTeamIds: string[],
  overrides: Partial<GroupedTrackedMatch> = {},
): GroupedTrackedMatch => ({ ...BASE_MATCH, trackedTeamIds, ...overrides });

describe("myMatchesHelpers", () => {
  describe("groupFinalizedMatches", () => {
    it("should merge dual-team rows of the same match into one entry with Home tracked first", () => {
      const grouped = groupFinalizedMatches([
        buildRow({ trackedTeamId: GUEST_ID }),
        buildRow({ id: "match-2", trackedTeamId: GUEST_ID }),
        buildRow({ trackedTeamId: HOME_ID }),
      ]);

      expect(grouped.map((match) => match.id)).toEqual(["match-1", "match-2"]);
      expect(grouped[0].trackedTeamIds).toEqual([HOME_ID, GUEST_ID]);
      expect(grouped[1].trackedTeamIds).toEqual([GUEST_ID]);
      expect(grouped[0]).not.toHaveProperty("trackedTeamId");
    });

    it("should deduplicate tracked team IDs and ignore empty ones", () => {
      const grouped = groupFinalizedMatches([
        buildRow({ trackedTeamId: HOME_ID }),
        buildRow({ trackedTeamId: HOME_ID }),
        buildRow({ trackedTeamId: "" }),
      ]);

      expect(grouped).toHaveLength(1);
      expect(grouped[0].trackedTeamIds).toEqual([HOME_ID]);
    });

    it("should keep unknown tracked team IDs after the Home and Guest teams", () => {
      const grouped = groupFinalizedMatches([
        buildRow({ trackedTeamId: "other-team" }),
        buildRow({ trackedTeamId: GUEST_ID }),
      ]);

      expect(grouped[0].trackedTeamIds).toEqual([GUEST_ID, "other-team"]);
    });

    it("should filter out rows without finite numeric scores", () => {
      const grouped = groupFinalizedMatches([
        buildRow({ id: "scheduled", homeScore: null, guestScore: null }),
        buildRow({ id: "partial", homeScore: 2, guestScore: null }),
        buildRow({ id: "invalid", homeScore: Number.NaN }),
        buildRow({ id: "finalized" }),
      ]);

      expect(grouped.map((match) => match.id)).toEqual(["finalized"]);
    });
  });

  describe("getTrackedTeamsForMatch", () => {
    it("should describe both tracked teams in Home, Guest order", () => {
      const match = buildGroupedMatch([HOME_ID, GUEST_ID]);

      expect(getTrackedTeamsForMatch(match)).toEqual([
        { teamId: HOME_ID, teamName: "Dolphins", side: "Home" },
        { teamId: GUEST_ID, teamName: "Sharks", side: "Guest" },
      ]);
    });

    it("should describe a single tracked team and skip unknown team IDs", () => {
      expect(
        getTrackedTeamsForMatch(buildGroupedMatch([GUEST_ID, "other-team"])),
      ).toEqual([{ teamId: GUEST_ID, teamName: "Sharks", side: "Guest" }]);
    });
  });

  describe("formatTrackedTeamLabel", () => {
    it("should prefix the team name with its side", () => {
      expect(
        formatTrackedTeamLabel({
          teamId: HOME_ID,
          teamName: "Dolphins",
          side: "Home",
        }),
      ).toBe("Home: Dolphins");
    });
  });

  describe("removeTrackedTeamFromMatches", () => {
    it("should remove only the untracked team and keep the match card", () => {
      const other = buildGroupedMatch([HOME_ID], { id: "match-2" });
      const matches = [buildGroupedMatch([HOME_ID, GUEST_ID]), other];

      const result = removeTrackedTeamFromMatches(matches, "match-1", HOME_ID);

      expect(result).toHaveLength(2);
      expect(result[0].trackedTeamIds).toEqual([GUEST_ID]);
      expect(result[1]).toBe(other);
      expect(matches[0].trackedTeamIds).toEqual([HOME_ID, GUEST_ID]);
    });

    it("should remove the match card once its last tracked team is untracked", () => {
      const result = removeTrackedTeamFromMatches(
        [buildGroupedMatch([GUEST_ID])],
        "match-1",
        GUEST_ID,
      );

      expect(result).toEqual([]);
    });
  });

  describe("findRemainingTrackedTeamId", () => {
    it("should resolve the remaining team from the latest entry of the match", () => {
      const staleMatch = buildGroupedMatch([HOME_ID]);
      const latest = [buildGroupedMatch([HOME_ID, GUEST_ID])];

      expect(findRemainingTrackedTeamId(latest, staleMatch, HOME_ID)).toBe(
        GUEST_ID,
      );
    });

    it("should fall back to the given match when it is not in the list", () => {
      expect(
        findRemainingTrackedTeamId(
          [],
          buildGroupedMatch([HOME_ID, GUEST_ID]),
          GUEST_ID,
        ),
      ).toBe(HOME_ID);
    });

    it("should return undefined once no other tracked team remains", () => {
      const match = buildGroupedMatch([GUEST_ID]);
      expect(
        findRemainingTrackedTeamId([match], match, GUEST_ID),
      ).toBeUndefined();
    });
  });

  describe("formatMatchMetadata", () => {
    it("should join the match number and venue", () => {
      expect(formatMatchMetadata({ matchNumber: "3", venue: "Pool 1" })).toBe(
        "Match #3 · Pool 1",
      );
    });

    it("should omit missing or blank parts", () => {
      expect(formatMatchMetadata({ matchNumber: " 7 ", venue: null })).toBe(
        "Match #7",
      );
      expect(formatMatchMetadata({ matchNumber: null, venue: "Arena" })).toBe(
        "Arena",
      );
      expect(formatMatchMetadata({ matchNumber: "  ", venue: "" })).toBe("");
    });
  });

  describe("formatMatchDate", () => {
    it("should format valid dates and keep invalid dates readable", () => {
      expect(formatMatchDate("2026-08-25T15:00:00.000Z")).toContain("2026");
      expect(formatMatchDate("invalid-date-string")).toBe("Invalid Date");
    });
  });

  describe("getReportTeamContext", () => {
    it("should offer both teams when Home and Guest are tracked", () => {
      expect(
        getReportTeamContext(buildGroupedMatch([HOME_ID, GUEST_ID])),
      ).toEqual({
        teamId: HOME_ID,
        teamName: "Dolphins",
        guestTeamId: GUEST_ID,
        guestTeamName: "Sharks",
      });
    });

    it("should scope the report to the Home team only when only Home is tracked", () => {
      const context = getReportTeamContext(buildGroupedMatch([HOME_ID]));

      expect(context).toEqual({ teamId: HOME_ID, teamName: "Dolphins" });
      expect(context?.guestTeamId).toBeUndefined();
      expect(context?.guestTeamName).toBeUndefined();
    });

    it("should scope the report to the Guest team only when only Guest is tracked", () => {
      const context = getReportTeamContext(buildGroupedMatch([GUEST_ID]));

      expect(context).toEqual({ teamId: GUEST_ID, teamName: "Sharks" });
      expect(context?.guestTeamId).toBeUndefined();
      expect(context?.guestTeamName).toBeUndefined();
    });

    it("should return null when the tracked team is not a team of the match", () => {
      expect(
        getReportTeamContext(buildGroupedMatch(["unrecognized-team"])),
      ).toBeNull();
    });

    it("should return null when no team is tracked", () => {
      expect(getReportTeamContext(buildGroupedMatch([]))).toBeNull();
    });
  });

  describe("toCachedMatchRecord", () => {
    it("should build a non-draft cache record for the primary tracked team", () => {
      const match = buildGroupedMatch([HOME_ID, GUEST_ID]);

      expect(toCachedMatchRecord(match)).toEqual({
        id: "match-1",
        tournamentId: "tourn-1",
        homeTeamId: HOME_ID,
        guestTeamId: GUEST_ID,
        scheduledAt: "2026-08-25T15:00:00.000Z",
        matchNumber: "3",
        venue: "Pool 1",
        temperature: 25,
        homeScore: 8,
        guestScore: 6,
        reviewVideoUrl: null,
        createdAt: "2026-08-25T14:00:00.000Z",
        trackedTeamId: HOME_ID,
        isLocalDraft: false,
      });
    });

    it("should keep the review video URL of the server, even when it was removed there", () => {
      const reviewVideoUrl = "https://cdn.example.com/match.mp4";
      const cached = toCachedMatchRecord(
        buildGroupedMatch([HOME_ID], { reviewVideoUrl }),
      );
      expect(cached.reviewVideoUrl).toBe(reviewVideoUrl);

      const updated = toCachedMatchRecord(
        buildGroupedMatch([HOME_ID], { reviewVideoUrl: null }),
        cached,
      );
      expect(updated.reviewVideoUrl).toBeNull();
    });

    it("should preserve local-only fields of an existing record", () => {
      const record = toCachedMatchRecord(
        buildGroupedMatch([GUEST_ID], {
          createdAt: "",
          matchNumber: null,
          venue: null,
          temperature: null,
        }),
        {
          id: "match-1",
          tournamentId: "tourn-1",
          homeTeamId: HOME_ID,
          guestTeamId: GUEST_ID,
          scheduledAt: "2026-08-25T15:00:00.000Z",
          matchNumber: null,
          venue: null,
          temperature: null,
          homeScore: 7,
          guestScore: 5,
          createdAt: "2026-08-20T10:00:00.000Z",
          userId: "user-owner-123",
          selectedTeamId: GUEST_ID,
        },
      );

      expect(record).toEqual(
        expect.objectContaining({
          homeScore: 8,
          guestScore: 6,
          createdAt: "2026-08-20T10:00:00.000Z",
          userId: "user-owner-123",
          selectedTeamId: GUEST_ID,
          trackedTeamId: GUEST_ID,
          isLocalDraft: false,
        }),
      );
    });
  });

  describe("toCachedMatchRecord createdAt fallback", () => {
    it("should fall back to the scheduled date when no creation date is known", () => {
      const record = toCachedMatchRecord(
        buildGroupedMatch([HOME_ID], { createdAt: "" }),
      );

      expect(record.createdAt).toBe("2026-08-25T15:00:00.000Z");
    });
  });

  describe("resolveErrorMessage", () => {
    it("should prefer a non-empty error message over the fallback", () => {
      expect(resolveErrorMessage(new Error("Boom"), "Fallback")).toBe("Boom");
      expect(resolveErrorMessage(new Error("  "), "Fallback")).toBe("Fallback");
      expect(resolveErrorMessage("boom", "Fallback")).toBe("Fallback");
    });
  });
});
