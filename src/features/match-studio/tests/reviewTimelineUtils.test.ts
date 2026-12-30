import { describe, expect, it } from "vitest";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { createEventLabeler } from "../utils/eventDefinitionRules";
import {
  compareEvents,
  describeEvent,
  filterEvents,
  findReviewNeighbor,
  isProtocolEvent,
  NO_FILTER,
} from "../utils/reviewTimelineUtils";
import { createDraftEvent, createGoalPair } from "./fixtures/draftFixtures";
import {
  WATER_POLO_DEFINITIONS,
  WATER_POLO_EVENT_IDS as IDS,
} from "./fixtures/waterPoloCatalog";

/** Steal of a home player; the id is its time. */
const createSteal = (
  videoTimeSec: number,
  changes: Partial<StudioDraftEvent> = {},
): StudioDraftEvent =>
  createDraftEvent(IDS.steal, "home", 4, videoTimeSec, {
    id: String(videoTimeSec),
    ...changes,
  });

const OPEN = { needsReview: true };

describe("order of the events", () => {
  it("follows the periods, the timestamps and then the video", () => {
    const early = createSteal(50);
    const outsideVideo = createSteal(50, { id: "unseen", videoTimeSec: null });
    const alsoOutside = { ...outsideVideo, id: "unseen too" };
    const late = createSteal(90);
    const secondPeriod = createSteal(10, { id: "second", periodNumber: 2 });

    const events = [secondPeriod, late, outsideVideo, alsoOutside, early];

    expect(events.toSorted(compareEvents)).toEqual([
      early,
      outsideVideo,
      alsoOutside,
      late,
      secondPeriod,
    ]);
  });
});

describe("names of the events", () => {
  const labelEvent = createEventLabeler(WATER_POLO_DEFINITIONS);
  const describeIt = (event: StudioDraftEvent) =>
    describeEvent(event, labelEvent);

  it("tell a conceded goal from a goal, although TTA calls both the same", () => {
    const [goal, conceded] = createGoalPair(5, 100);
    expect([goal.eventName, conceded.eventName]).toEqual(["Goal", "Goal"]);

    expect([goal, conceded].map(describeIt)).toEqual([
      "Goal #5",
      "Goal Conceded #1",
    ]);
  });

  it("contain the cap if it is known", () => {
    expect(describeIt(createSteal(50))).toBe("Steal #4");
    expect(describeIt(createSteal(50, { resolvedCapNumber: null }))).toBe(
      "Steal",
    );
  });

  it("tell events of the protocol from those of the video", () => {
    expect(isProtocolEvent(createSteal(50))).toBe(true);
    expect(isProtocolEvent(createSteal(50, { source: "protocol_mirrored" }))).toBe(
      true,
    );
    expect(isProtocolEvent(createSteal(50, { source: "visual" }))).toBe(false);
  });
});

describe("filters", () => {
  const resolved = createSteal(10);
  const doubtful = createSteal(20, OPEN);
  const unresolved = createSteal(30, { ...OPEN, matchLineupId: null });
  const guest = createSteal(40, { ...OPEN, teamSide: "guest" });
  const second = createSteal(700, OPEN);
  const events = [resolved, doubtful, unresolved, guest, second];

  it.each([
    ["everything", {}, events],
    ["reviews", { status: "needs_review" }, [doubtful, unresolved, guest, second]],
    ["events without a player", { status: "unresolved" }, [unresolved]],
    ["one team", { teamSide: "guest" }, [guest]],
    ["one period", { periodNumber: 2 }, [second]],
    [
      "all of it together",
      { status: "needs_review", teamSide: "home", periodNumber: 1 },
      [doubtful, unresolved],
    ],
  ] as const)("show %s", (_name, changes, expected) => {
    expect(filterEvents(events, { ...NO_FILTER, ...changes })).toEqual(expected);
  });
});

describe("jumps between the reviews", () => {
  const events = [
    createSteal(10, OPEN),
    createSteal(20),
    createSteal(30, OPEN),
    createSteal(40),
    createSteal(50, OPEN),
  ];
  const find = (
    cursor: StudioDraftEvent | null,
    direction: "previous" | "next",
    list = events,
  ) => findReviewNeighbor(list, cursor, direction)?.id;

  it("start at the end that lies in their direction", () => {
    expect(find(null, "next")).toBe("10");
    expect(find(null, "previous")).toBe("50");
  });

  it("skip reviewed events and go on at the other end", () => {
    expect(find(events[1], "next")).toBe("30");
    expect(find(events[1], "previous")).toBe("10");
    expect(find(events[2], "next")).toBe("50");
    expect(find(events[4], "next")).toBe("10");
    expect(find(events[0], "previous")).toBe("50");
  });

  it("go on from the place of an event that is not listed any more", () => {
    const deleted = createSteal(35, OPEN);

    expect(find(deleted, "next")).toBe("50");
    expect(find(deleted, "previous")).toBe("30");
    expect(find(createSteal(60), "next")).toBe("10");
    expect(find(createSteal(5), "previous")).toBe("50");
  });

  it("stay at the only open review and end with the last one", () => {
    const only = createSteal(10, OPEN);

    expect(find(only, "next", [only, events[1]])).toBe("10");
    expect(find(events[1], "next", [events[1]])).toBeUndefined();
    expect(find(null, "next", [])).toBeUndefined();
  });
});
