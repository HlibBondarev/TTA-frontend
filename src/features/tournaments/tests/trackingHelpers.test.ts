import { describe, it, expect } from "vitest";
import type { SportConfigurationLookup } from "../../../db/ttaDatabase";
import {
  CONFIGURATION_NOT_FOUND_ERROR,
  EMPTY_LINEUP_ERROR,
  getTeamLineup,
  getTrackingBlockReason,
  INVALID_ACTIVE_PLAYERS_LIMIT_ERROR,
  MISSING_IDENTITY_ERROR,
  MISSING_TOURNAMENT_CONFIG_ERROR,
  resolveTrackingConfiguration,
  TRACKING_FORBIDDEN_ERROR,
  UNFINISHED_MATCH_NOTICE,
  validateTrackingRequest,
  type TrackingRequestInput,
} from "../utils/trackingHelpers";

const baseInput: TrackingRequestInput = {
  match: { id: "m-1" },
  teamId: "team-a",
  tournament: { sportId: "sport-1", configurationId: "config-1" },
  canTrack: true,
  hasUnfinishedMatch: false,
  lineupSize: 7,
};

const buildConfig = (
  overrides: Partial<SportConfigurationLookup> = {},
): SportConfigurationLookup => ({
  id: "config-1",
  sportId: "sport-1",
  usesCleanTime: true,
  periodsCount: 4,
  periodDurationMinutes: 8,
  fieldSize: "30x20",
  rosterLimit: 15,
  lineupLimit: 13,
  activePlayersLimit: 7,
  maxPersonalFouls: 3,
  ...overrides,
});

describe("trackingHelpers", () => {
  describe("validateTrackingRequest", () => {
    it("should return a normalized tracking target for valid input from an authorized user", () => {
      expect(validateTrackingRequest(baseInput)).toEqual({
        ok: true,
        target: {
          matchId: "m-1",
          teamId: "team-a",
          sportId: "sport-1",
          configurationId: "config-1",
        },
      });
    });

    it("should reject users who are neither the organizer nor a global admin", () => {
      expect(
        validateTrackingRequest({ ...baseInput, canTrack: false }),
      ).toEqual({ ok: false, error: TRACKING_FORBIDDEN_ERROR });
    });

    it("should check permission before any other precondition", () => {
      expect(
        validateTrackingRequest({
          match: { id: undefined },
          teamId: "  ",
          tournament: {},
          canTrack: false,
          hasUnfinishedMatch: true,
          lineupSize: 0,
        }),
      ).toEqual({ ok: false, error: TRACKING_FORBIDDEN_ERROR });
    });

    it.each<[string, Partial<TrackingRequestInput>, string]>([
      [
        "missing match id",
        { match: { id: undefined } },
        MISSING_IDENTITY_ERROR,
      ],
      ["blank team id", { teamId: "  " }, MISSING_IDENTITY_ERROR],
      [
        "missing sport id",
        { tournament: { configurationId: "config-1" } },
        MISSING_TOURNAMENT_CONFIG_ERROR,
      ],
      [
        "missing configuration id",
        { tournament: { sportId: "sport-1" } },
        MISSING_TOURNAMENT_CONFIG_ERROR,
      ],
      [
        "an unfinished local match",
        { hasUnfinishedMatch: true },
        UNFINISHED_MATCH_NOTICE,
      ],
      ["an empty lineup", { lineupSize: 0 }, EMPTY_LINEUP_ERROR],
    ])("should reject %s", (_label, overrides, expectedError) => {
      expect(validateTrackingRequest({ ...baseInput, ...overrides })).toEqual({
        ok: false,
        error: expectedError,
      });
    });
  });

  describe("resolveTrackingConfiguration", () => {
    it("should return the active players limit and max personal fouls", () => {
      expect(
        resolveTrackingConfiguration(
          [buildConfig({ id: "other" }), buildConfig()],
          "config-1",
        ),
      ).toEqual({ activePlayersLimit: 7, maxPersonalFouls: 3 });
    });

    it("should throw when the configuration is not found", () => {
      expect(() =>
        resolveTrackingConfiguration(
          [buildConfig({ id: "other" })],
          "config-1",
        ),
      ).toThrow(CONFIGURATION_NOT_FOUND_ERROR);
    });

    it("should throw when the active players limit is invalid", () => {
      expect(() =>
        resolveTrackingConfiguration(
          [buildConfig({ activePlayersLimit: 0 })],
          "config-1",
        ),
      ).toThrow(INVALID_ACTIVE_PLAYERS_LIMIT_ERROR);
    });
  });

  describe("getTeamLineup", () => {
    const match = { homeTeamId: "team-a", guestTeamId: "team-b" };
    const lineups = {
      home: [{ id: "home-1" }],
      guest: [{ id: "guest-1" }, { id: "guest-2" }],
    };

    it("should return the lineup of the requested team", () => {
      expect(getTeamLineup(lineups, match, "team-a")).toBe(lineups.home);
      expect(getTeamLineup(lineups, match, "team-b")).toBe(lineups.guest);
    });

    it("should return an empty list for unknown teams or missing lineups", () => {
      expect(getTeamLineup(lineups, match, "team-c")).toEqual([]);
      expect(getTeamLineup(undefined, match, "team-a")).toEqual([]);
    });
  });

  describe("getTrackingBlockReason", () => {
    it("should prioritize the unfinished match reason", () => {
      expect(getTrackingBlockReason(true, 0, "Dynamo")).toBe(
        "Unavailable while an unfinished match session exists.",
      );
    });

    it("should explain an empty lineup", () => {
      expect(getTrackingBlockReason(false, 0, "Dynamo")).toBe(
        "No lineup submitted for Dynamo yet.",
      );
    });

    it("should return null when tracking is allowed", () => {
      expect(getTrackingBlockReason(false, 5, "Dynamo")).toBeNull();
    });
  });
});
