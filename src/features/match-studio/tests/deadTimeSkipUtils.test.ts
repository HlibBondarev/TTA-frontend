import { describe, expect, it } from "vitest";
import type { OffCameraSubstitutionWarning } from "../types/studioEngineTypes";
import {
  findDeadInterval,
  findNeighborWarning,
  getDeadIntervals,
  getPeriodTargets,
  getRestartTargets,
  getSkipTargetSec,
  getWarningSeekSec,
  keepWatchedInterval,
} from "../utils/deadTimeSkipUtils";
import { getPeriodBounds } from "../utils/videoTimeUtils";
import {
  createAnchor,
  createAnchors,
  createMatchVideo,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";

const { segmentMap } = createMatchVideo();
const periods = getPeriodBounds(createAnchors(), segmentMap, 1200);
const intervals = getDeadIntervals(createAnchors(), periods);
const GOAL_STOPPAGE = { startSec: 100, endSec: 160, resumeSec: 157 };

const createWarning = (videoTimeSec: number): OffCameraSubstitutionWarning => ({
  eventId: `event-${videoTimeSec}`,
  teamSide: "home",
  matchLineupId: getLineupId("home", 4),
  capNumber: 4,
  periodNumber: 1,
  videoTimeSec,
  actionCode: "Г",
  reason: "ON_BENCH",
  message: "Test",
});

describe("getDeadIntervals", () => {
  it("contains the stoppages and the breaks between the periods in time order", () => {
    expect(intervals).toEqual([
      GOAL_STOPPAGE,
      { startSec: 300, endSec: 360, resumeSec: 357 },
      { startSec: 580, endSec: 620, resumeSec: 617 },
      { startSec: 700, endSec: 760, resumeSec: 757 },
    ]);
  });

  it("joins stoppages with the break that follows", () => {
    const anchors = [
      ...createAnchors(),
      createAnchor("StoppageStart", 1, 570),
      createAnchor("StoppageEnd", 1, 590),
    ];

    expect(getDeadIntervals(anchors, periods)).toContainEqual({
      startSec: 570,
      endSec: 620,
      resumeSec: 617,
    });
  });

  it("leaves out a stoppage without a restart", () => {
    const anchors = [createAnchor("StoppageStart", 1, 500, "goal")];

    expect(getDeadIntervals(anchors, periods.slice(0, 1))).toEqual([]);
  });
});

describe("getSkipTargetSec", () => {
  it.each([
    ["at its start", 100, 157],
    ["in the middle", 130, 157],
    ["within the last 3 seconds", 157.5, null],
    ["before it", 99.9, null],
    ["after it", 160, null],
  ])("resumes 3 seconds before the restart: %s", (_case, timeSec, expected) => {
    expect(getSkipTargetSec(intervals, timeSec, null)).toBe(expected);
  });

  it.each([3, 2.5])("does not skip a stoppage of %d seconds", (durationSec) => {
    const anchors = [
      createAnchor("StoppageStart", 1, 200),
      createAnchor("StoppageEnd", 1, 200 + durationSec),
    ];
    const short = getDeadIntervals(anchors, periods.slice(0, 1));

    expect(short).toHaveLength(1);
    expect(getSkipTargetSec(short, 200, null)).toBeNull();
  });

  it("skips a stoppage that is a little longer than the buffer", () => {
    const anchors = [
      createAnchor("StoppageStart", 1, 200),
      createAnchor("StoppageEnd", 1, 203.5),
    ];

    expect(getSkipTargetSec(getDeadIntervals(anchors, []), 200, null)).toBe(
      200.5,
    );
  });

  it("lets a dead interval play that somebody has jumped into", () => {
    const watched = findDeadInterval(intervals, 110);

    expect(watched).toEqual(GOAL_STOPPAGE);
    expect(getSkipTargetSec(intervals, 110, watched)).toBeNull();
    // The next one is skipped again.
    expect(getSkipTargetSec(intervals, 300, watched)).toBe(357);
  });

  it("forgets the watched interval once the playback leaves it", () => {
    expect(keepWatchedInterval(GOAL_STOPPAGE, 159.9)).toBe(GOAL_STOPPAGE);
    expect(keepWatchedInterval(GOAL_STOPPAGE, 160)).toBeNull();
    expect(keepWatchedInterval(GOAL_STOPPAGE, 99)).toBeNull();
    expect(keepWatchedInterval(null, 130)).toBeNull();
  });
});

describe("quick jumps", () => {
  it("jumps to the start of every period", () => {
    expect(getPeriodTargets(periods)).toMatchObject([
      { label: "P1", periodNumber: 1, timeSec: 10 },
      { label: "P2", periodNumber: 2, timeSec: 620 },
    ]);
  });

  it("jumps to 3 seconds before the restarts after goals and timeouts", () => {
    const anchors = [
      ...createAnchors(),
      createAnchor("StoppageStart", 1, 400, "exclusion"),
      createAnchor("StoppageEnd", 1, 410),
      createAnchor("StoppageStart", 1, 450),
      createAnchor("StoppageEnd", 1, 460),
      createAnchor("StoppageStart", 1, 500, "goal"),
      createAnchor("StoppageEnd", 1, 502),
      createAnchor("StoppageStart", 1, 570, "goal"),
    ];

    expect(getRestartTargets(anchors)).toMatchObject([
      { label: "Goal", periodNumber: 1, timeSec: 157 },
      { label: "Timeout", periodNumber: 1, timeSec: 357 },
      { label: "Goal", periodNumber: 1, timeSec: 500 },
      { label: "Goal", periodNumber: 2, timeSec: 757 },
    ]);
  });

  it.each([
    [120, 117],
    [2, 0],
  ])("shows a warning at %d seconds from %d on", (timeSec, expected) => {
    expect(getWarningSeekSec(createWarning(timeSec))).toBe(expected);
  });

  it("finds the warnings around the position of the video", () => {
    const warnings = [50, 200, 200.5].map(createWarning);
    const [first, second, third] = warnings;

    expect(findNeighborWarning(warnings, 0, "previous")).toBeUndefined();
    expect(findNeighborWarning(warnings, 0, "next")).toBe(first);
    // Right after a jump, the next warning is another one, even if it is close.
    expect(findNeighborWarning(warnings, 197, "next")).toBe(third);
    expect(findNeighborWarning(warnings, 197, "previous")).toBe(first);
    expect(findNeighborWarning(warnings, 210, "previous")).toBe(third);
    expect(findNeighborWarning(warnings, 210, "next")).toBeUndefined();
    expect(second.videoTimeSec).toBe(200);
  });
});
