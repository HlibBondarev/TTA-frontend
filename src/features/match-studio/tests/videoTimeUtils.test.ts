import { describe, expect, it } from "vitest";
import {
  findPeriodAt,
  formatVideoTime,
  getPeriodBounds,
  getStoppagesByPeriod,
  parseTimestampUs,
  parseVideoTime,
  roundToMs,
  toVideoTimestamp,
} from "../utils/videoTimeUtils";
import {
  createAnchor,
  createAnchors,
  createMatchVideo,
  VIDEO_START,
} from "./fixtures/draftFixtures";

const { segmentMap } = createMatchVideo();

describe("timestamps of the review video", () => {
  it.each([
    [VIDEO_START, 0, "2026-12-05T10:00:00Z"],
    [VIDEO_START, 60, "2026-12-05T10:01:00Z"],
    [VIDEO_START, 12.345, "2026-12-05T10:00:12.345000Z"],
    [VIDEO_START, 204.533333, "2026-12-05T10:03:24.533333Z"],
    ["2026-12-05T10:00:00.000001Z", 0.999999, "2026-12-05T10:00:01Z"],
    ["2026-12-05T12:00:00.25+02:00", 0.5, "2026-12-05T10:00:00.750000Z"],
  ])("counts from %s by %d seconds", (start, timeSec, expected) => {
    expect(toVideoTimestamp(start, timeSec)).toBe(expected);
  });

  it("keeps the microseconds that decide about the order of two events", () => {
    const first = parseTimestampUs("2026-12-05T10:00:00.000100Z");
    const second = parseTimestampUs("2026-12-05T10:00:00.000101Z");

    expect(second - first).toBe(1);
  });

  it("rounds a position of the player to milliseconds", () => {
    expect(roundToMs(12.3456789)).toBeCloseTo(12.346, 6);
  });
});

describe("video times as text", () => {
  it.each([
    [0, "0:00.0"],
    [204.54, "3:24.5"],
    [59.96, "1:00.0"],
    [3723.04, "1:02:03.0"],
  ])("formats %d seconds", (timeSec, expected) => {
    expect(formatVideoTime(timeSec)).toBe(expected);
  });

  it.each([
    ["3:24.5", 204.5],
    [" 3:24,5 ", 204.5],
    ["204.5", 204.5],
    ["75:10", 4510],
    ["1:02:03", 3723],
    ["0:00.123", 0.123],
  ])("reads %j", (text, expected) => {
    expect(parseVideoTime(text)).toBe(expected);
  });

  it.each(["", "abc", "3:60", "3:", ":24", "1:60:00", "1:2:3:4", "-5", "1e3"])(
    "rejects %j",
    (text) => {
      expect(parseVideoTime(text)).toBeNull();
    },
  );
});

describe("getPeriodBounds", () => {
  it("takes the borders from the time anchors", () => {
    expect(getPeriodBounds(createAnchors(), segmentMap, 1200)).toEqual([
      { periodNumber: 1, shownFromSec: 0, startSec: 10, endSec: 580 },
      { periodNumber: 2, shownFromSec: 600, startSec: 620, endSec: 1190 },
    ]);
  });

  it("uses the recording where an anchor is missing", () => {
    const anchors = [
      createAnchor("PeriodStart", 1, 10),
      createAnchor("PeriodEnd", 2, 1190),
    ];

    expect(getPeriodBounds(anchors, segmentMap, 1200)).toMatchObject([
      { periodNumber: 1, startSec: 10, endSec: 600 },
      { periodNumber: 2, startSec: 600, endSec: 1190 },
    ]);
  });

  it("uses the length of the video without a segment map", () => {
    const anchors = [createAnchor("PeriodStart", 1, 10)];

    expect(getPeriodBounds(anchors, null, 500)).toEqual([
      { periodNumber: 1, shownFromSec: 10, startSec: 10, endSec: 500 },
    ]);
  });

  it("trusts the last of several anchors, like the engine", () => {
    const anchors = [
      createAnchor("PeriodStart", 1, 10),
      createAnchor("PeriodStart", 1, 25),
    ];

    expect(getPeriodBounds(anchors, segmentMap, 1200)[0].startSec).toBe(25);
  });

  it("ignores anchors that contradict each other", () => {
    const anchors = [
      createAnchor("PeriodStart", 1, 590),
      createAnchor("PeriodEnd", 1, 20),
    ];

    expect(getPeriodBounds(anchors, segmentMap, 1200)[0]).toMatchObject({
      startSec: 0,
      endSec: 600,
    });
  });

  it("knows no periods without anchors and recordings", () => {
    expect(getPeriodBounds([], null, 1200)).toEqual([]);
  });
});

describe("findPeriodAt", () => {
  const periods = getPeriodBounds(createAnchors(), segmentMap, 1200);

  it.each([
    [0, 1],
    [590, 1],
    // The swim-off comes later, but the video already shows the second period.
    [600, 2],
    [1200, 2],
  ])("finds the period at %d seconds", (timeSec, expected) => {
    expect(findPeriodAt(periods, timeSec)?.periodNumber).toBe(expected);
  });

  it("falls back to the first period", () => {
    const [, second] = periods;

    expect(findPeriodAt([second], 5)).toBe(second);
    expect(findPeriodAt([], 5)).toBeUndefined();
  });
});

describe("getStoppagesByPeriod", () => {
  it("pairs the anchors of every period like the engine", () => {
    const stoppages = getStoppagesByPeriod([
      createAnchor("StoppageEnd", 1, 50),
      createAnchor("StoppageStart", 1, 100, "goal"),
      createAnchor("StoppageStart", 1, 120, "timeout"),
      createAnchor("StoppageStart", 1, 160, "penalty"),
      createAnchor("StoppageEnd", 1, 160),
      createAnchor("StoppageEnd", 2, 700, "goal"),
      createAnchor("StoppageStart", 2, 650),
    ]);

    expect(stoppages).toEqual(
      new Map([
        [
          1,
          [
            // The goal has no restart of its own, and one stoppage ends before the next one starts.
            { startSec: 120, endSec: 160, reason: "timeout" },
            { startSec: 160, endSec: Infinity, reason: "penalty" },
          ],
        ],
        [2, [{ startSec: 650, endSec: 700, reason: "goal" }]],
      ]),
    );
  });
});
