import { describe, expect, it } from "vitest";
import type {
  OffCameraSubstitutionWarning,
  StudioDraftEvent,
  StudioDraftTimeAnchor,
} from "../types/studioEngineTypes";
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
  createDefinitions,
  createDraftEvent,
  createGoalPair,
  createMatchVideo,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";
import {
  WATER_POLO_DEFINITIONS,
  WATER_POLO_EVENT_IDS as IDS,
} from "./fixtures/waterPoloCatalog";

/** Jumps of a water polo match. */
const getTargets = (
  anchors: readonly StudioDraftTimeAnchor[],
  events: readonly StudioDraftEvent[] = [],
  definitions = WATER_POLO_DEFINITIONS,
) => getRestartTargets(anchors, events, definitions);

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

  it("jumps to 3 seconds before a restart, or to a whistle without one", () => {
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

    const title = "Jumps to 3 seconds before the restart";
    expect(getTargets(anchors)).toEqual([
      {
        id: "restart-1-100",
        label: "Goal",
        title,
        periodNumber: 1,
        timeSec: 157,
      },
      {
        id: "restart-1-300",
        label: "Timeout",
        title,
        periodNumber: 1,
        timeSec: 357,
      },
      {
        id: "restart-1-500",
        label: "Goal",
        title,
        periodNumber: 1,
        timeSec: 500,
      },
      {
        id: "restart-1-570",
        label: "Goal",
        title: "Jumps to the goal whistle, because its restart was not found",
        periodNumber: 1,
        timeSec: 570,
      },
      {
        id: "restart-2-700",
        label: "Goal",
        title,
        periodNumber: 2,
        timeSec: 757,
      },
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

describe("quick jumps of the protocol", () => {
  const PROTOCOL = { source: "protocol" } as const;
  const createGoal = (
    videoTimeSec: number,
    changes: Partial<StudioDraftEvent> = {},
  ) => createDraftEvent(IDS.goal, "home", 4, videoTimeSec, changes);
  const createTimeout = (videoTimeSec: number) =>
    createDraftEvent(IDS.timeout, "home", 1, videoTimeSec);
  const createConceded = (
    videoTimeSec: number,
    changes: Partial<StudioDraftEvent> = {},
  ) =>
    createDraftEvent(IDS.goalConceded, "guest", 1, videoTimeSec, {
      source: "protocol_mirrored",
      ...changes,
    });
  /** Times of all jumps; the anchors have goals at 100 and 700 s and a timeout at 300 s. */
  const getTimes = (
    events: readonly StudioDraftEvent[],
    anchors = createAnchors(),
  ) => getTargets(anchors, events).map(({ timeSec }) => timeSec);

  it("fill in goals and timeouts without a stoppage in the order of time", () => {
    const events = [createTimeout(450), createGoal(220)];

    expect(getTargets(createAnchors(), events)).toMatchObject([
      { label: "Goal", timeSec: 157 },
      {
        id: `protocol-${events[1].id}`,
        label: "Goal",
        title:
          "Jumps to the goal of the protocol, because no stoppage was found for it",
        periodNumber: 1,
        timeSec: 220,
      },
      { label: "Timeout", timeSec: 357 },
      {
        label: "Timeout",
        title:
          "Jumps to the timeout of the protocol, because no stoppage was found for it",
        timeSec: 450,
      },
      { label: "Goal", periodNumber: 2, timeSec: 757 },
    ]);
  });

  it("do not repeat a goal or a timeout that has a stoppage", () => {
    const events = [
      ...createGoalPair(4, 98, PROTOCOL),
      createTimeout(301),
      createGoal(712),
    ];

    expect(getTimes(events)).toEqual([157, 357, 757]);
  });

  it("do not repeat a goal whose restart was not found", () => {
    const anchors = [createAnchor("StoppageStart", 1, 500, "goal")];

    expect(getTimes([createGoal(498)], anchors)).toEqual([500]);
  });

  it("keep two goals in a row apart", () => {
    // Only the second one has a stoppage, although the first one is close to it as well.
    expect(getTimes([createGoal(85), createGoal(99)])).toEqual([
      85, 157, 357, 757,
    ]);
    expect(getTimes([createGoal(99), createGoal(110)])).toEqual([
      110, 157, 357, 757,
    ]);
  });

  it("match every stoppage of two goals in a row once", () => {
    const anchors = [
      createAnchor("StoppageStart", 1, 100, "goal"),
      createAnchor("StoppageEnd", 1, 105),
      createAnchor("StoppageStart", 1, 112, "goal"),
      createAnchor("StoppageEnd", 1, 130),
    ];

    expect(getTimes([createGoal(98), createGoal(110)], anchors)).toEqual([
      102, 127,
    ]);
  });

  it("only match a stoppage of the same period and kind", () => {
    const events = [createGoal(300), createGoal(701, { periodNumber: 1 })];

    expect(getTimes(events)).toEqual([157, 300, 357, 701, 757]);
  });

  it("do not match a whistle that is far away", () => {
    expect(getTimes([createGoal(120)])).toEqual([157, 357, 757]);
    expect(getTimes([createGoal(120.5)])).toEqual([120.5, 157, 357, 757]);
  });

  it("list a goal of both teams once", () => {
    const pair = createGoalPair(4, 220, PROTOCOL);
    const [goal, conceded] = pair;

    expect(getTimes(pair)).toEqual([157, 220, 357, 757]);
    // One of the two links is enough.
    expect(getTimes([{ ...goal, mirroredEventId: null }, conceded])).toEqual([
      157, 220, 357, 757,
    ]);
    expect(getTimes([goal, { ...conceded, mirroredEventId: null }])).toEqual([
      157, 220, 357, 757,
    ]);
  });

  it("know a conceded goal of a project with a single team", () => {
    const orphan = createConceded(220);

    expect(getTimes([orphan])).toEqual([157, 220, 357, 757]);
    expect(getTimes([{ ...orphan, mirroredEventId: "missing" }])).toEqual([
      157, 220, 357, 757,
    ]);
    expect(getTimes([createConceded(101)])).toEqual([157, 357, 757]);
  });

  it.each<[string, StudioDraftEvent]>([
    ["a goal that only the video shows", createGoal(220, { source: "visual" })],
    ["a goal without a time", createGoal(220, { videoTimeSec: null })],
    ["another action", createDraftEvent(IDS.exclusion, "home", 4, 220)],
  ])("leave out %s", (_name, event) => {
    expect(getTimes([event])).toEqual([157, 357, 757]);
  });

  describe("for a goal that is an event of the whole team", () => {
    const TEAM = { isTeamEvent: true } as const;
    const definitions = createDefinitions({
      [IDS.goal]: TEAM,
      [IDS.goalConceded]: TEAM,
    });
    const getJumps = (events: readonly StudioDraftEvent[]) =>
      getTargets(createAnchors(), events, definitions).map(
        ({ label, timeSec }) => `${label} ${timeSec}`,
      );
    const STOPPAGES = ["Goal 157", "Timeout 357", "Goal 757"];

    it("belong to the stoppage of the goal instead of adding a timeout", () => {
      expect(getJumps([createGoal(98, TEAM)])).toEqual(STOPPAGES);
    });

    it("lead to a goal if it has no stoppage", () => {
      expect(getJumps([createGoal(220, TEAM)])).toEqual([
        "Goal 157",
        "Goal 220",
        "Timeout 357",
        "Goal 757",
      ]);
    });

    it("list it once for both teams", () => {
      const pair = createGoalPair(4, 220, { ...PROTOCOL, ...TEAM });

      expect(getJumps(pair)).toEqual([
        "Goal 157",
        "Goal 220",
        "Timeout 357",
        "Goal 757",
      ]);
    });

    it("still lead to a timeout for a team event without a score", () => {
      expect(getJumps([createTimeout(450)])).toEqual([
        "Goal 157",
        "Timeout 357",
        "Timeout 450",
        "Goal 757",
      ]);
      expect(getJumps([createTimeout(301)])).toEqual(STOPPAGES);
    });
  });
});
