import { describe, expect, it } from "vitest";
import { formatCleanMatchTime } from "../../utils/matchTimeUtils";

describe("formatCleanMatchTime", () => {
  it.each([
    ["00:03:31.3409960", "03:31"],
    ["00:04:26", "04:26"],
    ["01:05:12.5000000", "01:05:12"],
    ["00:00:00", "00:00"],
  ])("shows %s as %s", (timeSpan, expected) => {
    expect(formatCleanMatchTime(timeSpan)).toBe(expected);
  });

  it("cuts the fraction off instead of rounding it up", () => {
    expect(formatCleanMatchTime("00:07:59.9999999")).toBe("07:59");
  });

  it.each([
    ["3:31", "03:31"],
    ["03:31.5", "03:31"],
    ["75:05", "01:15:05"],
  ])("knows a time without hours: %s", (time, expected) => {
    expect(formatCleanMatchTime(time)).toBe(expected);
  });

  it.each([
    ["1.02:03:04.5000000", "26:03:04"],
    ["0.00:03:04", "03:04"],
  ])("adds the days to the hours: %s", (timeSpan, expected) => {
    expect(formatCleanMatchTime(timeSpan)).toBe(expected);
  });

  it.each(["", "-", "later", "12", "00:03:31.", "-00:03:31", "1:2:3:4"])(
    "leaves any other text alone: %j",
    (text) => {
      expect(formatCleanMatchTime(text)).toBe(text);
    },
  );

  it("ignores spaces around the time", () => {
    expect(formatCleanMatchTime(" 00:04:26 ")).toBe("04:26");
  });
});
