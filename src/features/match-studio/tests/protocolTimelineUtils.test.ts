import { describe, expect, it } from "vitest";
import {
  cleanTimeFromClock,
  formatClock,
  getSideOfColor,
  parseClock,
  parseRunningScore,
} from "../utils/protocolTimelineUtils";
import { createProtocol } from "./fixtures/studioFixtures";

describe("parseClock", () => {
  it.each([
    ["5:42", 342],
    ["08:00", 480],
    [" 0:07 ", 7],
    ["5:60", null],
    ["5.42", null],
    ["", null],
    [null, null],
  ])("reads %j as %s seconds", (text, expected) => {
    expect(parseClock(text)).toBe(expected);
  });
});

describe("formatClock", () => {
  it.each([
    [0, "0:00"],
    [67, "1:07"],
    [480, "8:00"],
  ])("formats %d seconds as %s", (seconds, expected) => {
    expect(formatClock(seconds)).toBe(expected);
  });
});

describe("parseRunningScore", () => {
  it.each([
    ["3-2", { white: 3, blue: 2 }],
    ["10 – 9", { white: 10, blue: 9 }],
    ["1:0", { white: 1, blue: 0 }],
    ["1-", null],
    ["x", null],
    [null, null],
  ])("reads %j", (text, expected) => {
    expect(parseRunningScore(text)).toEqual(expected);
  });
});

describe("cleanTimeFromClock", () => {
  it.each([
    [480, 0],
    [0, 480],
    [481, null],
    [null, null],
  ])("turns clock %s into elapsed time %s", (clockSeconds, expected) => {
    expect(cleanTimeFromClock(clockSeconds, 480)).toBe(expected);
  });
});

describe("getSideOfColor", () => {
  it("follows the cap color mapping", () => {
    const { capColorMapping } = createProtocol();

    expect(getSideOfColor(capColorMapping, "white")).toBe("home");
    expect(getSideOfColor(capColorMapping, "blue")).toBe("guest");
    expect(getSideOfColor(capColorMapping, null)).toBeNull();
  });
});
