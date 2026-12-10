import { describe, it, expect, vi, afterEach } from "vitest";
import {
  calculateElapsedSecondsSince,
  calculateElapsedStoppageSeconds,
  formatElapsedStoppage,
  parseStoppageStartMs,
} from "../utils/stoppageTimeUtils";

const STARTED_AT = "2026-09-03T10:05:00.000Z";
const STARTED_AT_MS = Date.parse(STARTED_AT);

describe("stoppageTimeUtils", () => {
  describe("parseStoppageStartMs", () => {
    it("parses a valid ISO timestamp into epoch milliseconds", () => {
      expect(parseStoppageStartMs(STARTED_AT)).toBe(STARTED_AT_MS);
    });

    it.each([null, undefined, "", "not-a-date"])(
      "returns null for missing or invalid input %j",
      (input) => {
        expect(parseStoppageStartMs(input)).toBeNull();
      },
    );
  });

  describe("calculateElapsedSecondsSince", () => {
    it("returns whole elapsed seconds, rounding down", () => {
      expect(calculateElapsedSecondsSince(1_000, 15_999)).toBe(14);
    });

    it("clamps a start in the future or non-finite input to 0", () => {
      expect(calculateElapsedSecondsSince(5_000, 1_000)).toBe(0);
      expect(calculateElapsedSecondsSince(Number.NaN, 1_000)).toBe(0);
      expect(calculateElapsedSecondsSince(1_000, Number.NaN)).toBe(0);
    });
  });

  describe("calculateElapsedStoppageSeconds", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("returns 0 at the exact stoppage start", () => {
      expect(calculateElapsedStoppageSeconds(STARTED_AT, STARTED_AT_MS)).toBe(
        0,
      );
    });

    it("returns sub-minute elapsed seconds", () => {
      expect(
        calculateElapsedStoppageSeconds(STARTED_AT, STARTED_AT_MS + 14_400),
      ).toBe(14);
    });

    it("returns multi-minute elapsed seconds", () => {
      expect(
        calculateElapsedStoppageSeconds(STARTED_AT, STARTED_AT_MS + 65_000),
      ).toBe(65);
    });

    it("returns elapsed seconds beyond 60 minutes", () => {
      expect(
        calculateElapsedStoppageSeconds(
          STARTED_AT,
          STARTED_AT_MS + 65 * 60_000,
        ),
      ).toBe(3_900);
    });

    it("clamps future timestamps to 0", () => {
      expect(
        calculateElapsedStoppageSeconds(STARTED_AT, STARTED_AT_MS - 5_000),
      ).toBe(0);
    });

    it.each([null, undefined, "", "garbage"])(
      "clamps missing or invalid timestamp %j to 0",
      (input) => {
        expect(calculateElapsedStoppageSeconds(input, STARTED_AT_MS)).toBe(0);
      },
    );

    it("defaults nowMs to the current wall-clock time", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(STARTED_AT_MS + 30_000);

      expect(calculateElapsedStoppageSeconds(STARTED_AT)).toBe(30);
    });
  });

  describe("formatElapsedStoppage", () => {
    it.each([
      [0, "00:00"],
      [14, "00:14"],
      [59, "00:59"],
      [60, "01:00"],
      [65, "01:05"],
      [3_599, "59:59"],
      [3_900, "65:00"],
    ])("formats %i seconds as %s", (totalSeconds, expected) => {
      expect(formatElapsedStoppage(totalSeconds)).toBe(expected);
    });

    it("normalizes negative, fractional and non-finite input", () => {
      expect(formatElapsedStoppage(-5)).toBe("00:00");
      expect(formatElapsedStoppage(14.9)).toBe("00:14");
      expect(formatElapsedStoppage(Number.NaN)).toBe("00:00");
      expect(formatElapsedStoppage(Number.POSITIVE_INFINITY)).toBe("00:00");
    });
  });
});
