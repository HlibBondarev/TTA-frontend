import { describe, it, expect } from "vitest";
import {
  areEditableResultInputsValid,
  calculateEventBasedScores,
  FINALIZATION_ABORTED_ERROR,
  FINALIZATION_FAILED_ERROR,
  formatTemperatureInput,
  getFinalizationErrorMessage,
  hasRecordedMatchResult,
  isValidScoreInput,
  parseEditableResult,
  parseTemperatureInput,
  stepScoreInput,
  toFallbackScores,
  toRecordedMatchResult,
  type EventScoreSource,
} from "../utils/matchResultHelpers";

describe("matchResultHelpers", () => {
  describe("hasRecordedMatchResult", () => {
    it("should return true only when both scores are finite numbers", () => {
      expect(hasRecordedMatchResult({ homeScore: 0, guestScore: 3 })).toBe(
        true,
      );
      expect(hasRecordedMatchResult({ homeScore: 2, guestScore: null })).toBe(
        false,
      );
      expect(
        hasRecordedMatchResult({ homeScore: undefined, guestScore: 1 }),
      ).toBe(false);
      expect(
        hasRecordedMatchResult({ homeScore: Number.NaN, guestScore: 1 }),
      ).toBe(false);
      expect(
        hasRecordedMatchResult({
          homeScore: Number.POSITIVE_INFINITY,
          guestScore: 1,
        }),
      ).toBe(false);
    });

    it("should return false for a missing match", () => {
      expect(hasRecordedMatchResult(undefined)).toBe(false);
      expect(hasRecordedMatchResult(null)).toBe(false);
    });
  });

  describe("toRecordedMatchResult", () => {
    it("should keep the recorded scores and a finite temperature as stored", () => {
      expect(
        toRecordedMatchResult({
          homeScore: 7,
          guestScore: 5,
          temperature: 0.0000001,
        }),
      ).toEqual({ homeScore: 7, guestScore: 5, temperature: 0.0000001 });
    });

    it("should map a missing or non-finite temperature to null", () => {
      expect(toRecordedMatchResult({ homeScore: 1, guestScore: 2 })).toEqual({
        homeScore: 1,
        guestScore: 2,
        temperature: null,
      });
      expect(
        toRecordedMatchResult({
          homeScore: 1,
          guestScore: 2,
          temperature: Number.NaN,
        }).temperature,
      ).toBeNull();
    });
  });

  describe("areEditableResultInputsValid", () => {
    it("should require valid scores and a valid temperature", () => {
      const validTemperature = parseTemperatureInput("21.5");
      expect(areEditableResultInputsValid("3", "2", validTemperature)).toBe(
        true,
      );
      expect(areEditableResultInputsValid("", "2", validTemperature)).toBe(
        false,
      );
      expect(areEditableResultInputsValid("3", "-1", validTemperature)).toBe(
        false,
      );
      expect(
        areEditableResultInputsValid("3", "2", parseTemperatureInput("1e-7")),
      ).toBe(false);
    });
  });

  describe("parseEditableResult", () => {
    it("should convert trimmed score inputs and the parsed temperature", () => {
      expect(
        parseEditableResult(" 4 ", "6", parseTemperatureInput("-2.5")),
      ).toEqual({ homeScore: 4, guestScore: 6, temperature: -2.5 });
      expect(parseEditableResult("0", "0", parseTemperatureInput(""))).toEqual(
        { homeScore: 0, guestScore: 0, temperature: null },
      );
    });
  });

  describe("toFallbackScores", () => {
    it("should default missing live scores to zero", () => {
      expect(toFallbackScores(undefined, null)).toEqual({
        homeScore: 0,
        guestScore: 0,
      });
      expect(toFallbackScores(4, 2)).toEqual({ homeScore: 4, guestScore: 2 });
    });
  });

  describe("formatTemperatureInput", () => {
    it("should format finite temperatures and blank out anything else", () => {
      expect(formatTemperatureInput(24.5)).toBe("24.5");
      expect(formatTemperatureInput(-2)).toBe("-2");
      expect(formatTemperatureInput(null)).toBe("");
      expect(formatTemperatureInput(undefined)).toBe("");
      expect(formatTemperatureInput(Number.NaN)).toBe("");
      expect(formatTemperatureInput("21")).toBe("");
    });
  });

  describe("isValidScoreInput", () => {
    it("should accept only non-negative integers", () => {
      expect(isValidScoreInput("0")).toBe(true);
      expect(isValidScoreInput(" 12 ")).toBe(true);
      expect(isValidScoreInput("")).toBe(false);
      expect(isValidScoreInput("-1")).toBe(false);
      expect(isValidScoreInput("1.5")).toBe(false);
      expect(isValidScoreInput("abc")).toBe(false);
    });
  });

  describe("parseTemperatureInput", () => {
    it("should treat an empty input as a valid missing temperature", () => {
      expect(parseTemperatureInput("  ")).toEqual({
        isValid: true,
        value: null,
      });
    });

    it("should parse strict decimal values", () => {
      expect(parseTemperatureInput("26.5")).toEqual({
        isValid: true,
        value: 26.5,
      });
      expect(parseTemperatureInput("-3")).toEqual({ isValid: true, value: -3 });
    });

    it("should reject non-decimal or non-finite values", () => {
      expect(parseTemperatureInput("0x10")).toEqual({
        isValid: false,
        value: null,
      });
      expect(parseTemperatureInput("1e3")).toEqual({
        isValid: false,
        value: null,
      });
      expect(parseTemperatureInput("9".repeat(400))).toEqual({
        isValid: false,
        value: null,
      });
    });
  });

  describe("stepScoreInput", () => {
    it("should apply the delta and clamp at zero", () => {
      expect(stepScoreInput("2", 1)).toBe("3");
      expect(stepScoreInput("0", -1)).toBe("0");
      expect(stepScoreInput("abc", 1)).toBe("1");
    });
  });

  describe("getFinalizationErrorMessage", () => {
    it("should map abort, error, and unknown failures to user-facing messages", () => {
      const abortError = new Error("signal is aborted without reason");
      abortError.name = "AbortError";

      expect(getFinalizationErrorMessage(abortError)).toBe(
        FINALIZATION_ABORTED_ERROR,
      );
      expect(getFinalizationErrorMessage(new Error("Sync failed"))).toBe(
        "Sync failed",
      );
      expect(getFinalizationErrorMessage("boom")).toBe(
        FINALIZATION_FAILED_ERROR,
      );
    });
  });

  describe("calculateEventBasedScores", () => {
    const baseSource: EventScoreSource = {
      lineups: [
        { id: "lineup-home", playerRosterId: "roster-home" },
        { id: "lineup-guest", playerRosterId: "roster-guest" },
      ],
      rosters: [
        { id: "roster-home", teamId: "home" },
        { id: "roster-guest", teamId: "guest" },
      ],
      definitions: [
        { id: "goal", isPositive: true, score: 1 },
        { id: "conceded", isPositive: false, score: 1 },
        { id: "steal", isPositive: true, score: 0 },
      ],
      events: [],
      homeTeamId: "home",
      guestTeamId: "guest",
      activeTeamId: "home",
    };

    it("should return null when no scoring event exists", () => {
      expect(
        calculateEventBasedScores({
          ...baseSource,
          events: [
            { matchLineupId: "lineup-home", eventDefinitionId: "steal" },
            { matchLineupId: "lineup-home", eventDefinitionId: "unknown" },
          ],
        }),
      ).toBeNull();
    });

    it("should credit positive events to the acting team and negative events to the opponent", () => {
      expect(
        calculateEventBasedScores({
          ...baseSource,
          events: [
            { matchLineupId: "lineup-home", eventDefinitionId: "goal" },
            { matchLineupId: "lineup-guest", eventDefinitionId: "goal" },
            { matchLineupId: "lineup-guest", eventDefinitionId: "conceded" },
            {
              matchLineupId: "lineup-home",
              eventDefinitionId: "goal",
              score: 3,
            },
          ],
        }),
      ).toEqual({ homeScore: 5, guestScore: 1 });
    });

    it("should attribute lineups without a roster to the active team", () => {
      expect(
        calculateEventBasedScores({
          ...baseSource,
          lineups: [{ id: "lineup-free", playerRosterId: null }],
          rosters: [],
          activeTeamId: "guest",
          events: [{ matchLineupId: "lineup-free", eventDefinitionId: "goal" }],
        }),
      ).toEqual({ homeScore: 0, guestScore: 1 });
    });

    it("should resolve the home side from the guest team or the active team when the home team is unknown", () => {
      const events = [
        { matchLineupId: "lineup-home", eventDefinitionId: "goal" },
      ];

      expect(
        calculateEventBasedScores({
          ...baseSource,
          homeTeamId: undefined,
          events,
        }),
      ).toEqual({ homeScore: 1, guestScore: 0 });

      expect(
        calculateEventBasedScores({
          ...baseSource,
          homeTeamId: undefined,
          guestTeamId: undefined,
          activeTeamId: "guest",
          events,
        }),
      ).toEqual({ homeScore: 0, guestScore: 1 });
    });

    it("should honour the legacy lowercase ispositive definition flag", () => {
      const legacyDefinition = {
        id: "legacy-goal",
        score: 1,
        ispositive: true,
      } as unknown as EventScoreSource["definitions"][number];

      expect(
        calculateEventBasedScores({
          ...baseSource,
          definitions: [legacyDefinition],
          events: [
            { matchLineupId: "lineup-home", eventDefinitionId: "legacy-goal" },
          ],
        }),
      ).toEqual({ homeScore: 1, guestScore: 0 });
    });
  });
});
