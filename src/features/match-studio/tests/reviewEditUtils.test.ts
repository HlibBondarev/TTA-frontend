import { describe, expect, it } from "vitest";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS as IDS } from "../utils/eventDefinitionIds";
import {
  addAnchor,
  addEvent,
  assignAnchorMoment,
  assignDefinition,
  assignLeadToGoal,
  assignLocation,
  assignMoment,
  assignPlayer,
  assignShotLocation,
  canMoveEvent,
  createManualAnchor,
  createManualEvent,
  deleteAnchor,
  deleteEvents,
  editAnchor,
  editEvent,
  editMatchFields,
  getDraftContent,
  REVIEW_REASONS,
  roundCoordinate,
  type MatchFields,
  type ReviewContent,
} from "../utils/reviewEditUtils";
import {
  createDefinitions,
  createDraft,
  createDraftEvent,
  createGoalPair,
  OTHER_EVENT_IDS,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";

const DEFAULT_FIELDS: MatchFields = {
  homeScore: "2",
  guestScore: "1",
  temperature: "",
  reviewVideoUrl: "",
  normalizeTime: true,
};
const MOMENT = {
  periodNumber: 1,
  videoTimeSec: 42.5,
  timestamp: "2026-12-05T10:00:42.500000Z",
};

const getDefinition = (id: string) => {
  const definition = createDefinitions({
    [IDS.goal]: { isPositive: true, isShot: true },
  }).find((item) => item.id === id);
  if (!definition) throw new Error(`There is no definition ${id}.`);
  return definition;
};

const createContent = (
  events: StudioDraftEvent[] = [...createGoalPair(5, 100)],
): ReviewContent => getDraftContent(createDraft({ events }));

const getIds = (items: readonly { id: string }[]) => items.map(({ id }) => id);

describe("fields of the match", () => {
  it("only keeps those that differ from their defaults", () => {
    const edited = editMatchFields(
      createContent(),
      { homeScore: "3", normalizeTime: false },
      DEFAULT_FIELDS,
    );
    expect(edited.matchFields).toEqual({ homeScore: "3", normalizeTime: false });

    const restored = editMatchFields(edited, { homeScore: "2" }, DEFAULT_FIELDS);

    expect(restored.matchFields).toEqual({ normalizeTime: false });
  });
});

describe("changes of the event list", () => {
  it("edits and adds events without touching the previous list", () => {
    const content = createContent();
    const [goal, conceded] = content.events;
    const steal = createDraftEvent(IDS.steal, "home", 4, 90);

    const edited = addEvent(
      editEvent(content, goal.id, { needsReview: true }),
      steal,
    );

    expect(edited.events).toEqual([
      { ...goal, needsReview: true },
      conceded,
      steal,
    ]);
    expect(content.events).toEqual([goal, conceded]);
  });

  it("deletes one event of a pair and lets the other one stand alone", () => {
    const content = createContent();
    const [goal, conceded] = content.events;

    expect(deleteEvents(content, [goal.id]).events).toEqual([
      { ...conceded, mirroredEventId: null },
    ]);
    expect(deleteEvents(content, [conceded.id]).events).toEqual([
      { ...goal, mirroredEventId: null },
    ]);
  });

  it("deletes a pair together and leaves the other events alone", () => {
    const pair = createGoalPair(5, 100);
    const otherPair = createGoalPair(6, 200);

    const content = deleteEvents(
      createContent([...pair, ...otherPair]),
      getIds(pair),
    );

    expect(content.events).toEqual(otherPair);
  });
});

describe("changes of an event", () => {
  it("names a player, which ends the review", () => {
    expect(
      assignPlayer({ lineupId: getLineupId("home", 7), capNumber: 7 }),
    ).toEqual({
      matchLineupId: getLineupId("home", 7),
      resolvedCapNumber: 7,
      needsReview: false,
    });
  });

  it("takes over everything that the definition decides", () => {
    expect(assignDefinition(getDefinition(OTHER_EVENT_IDS.save))).toEqual({
      eventDefinitionId: OTHER_EVENT_IDS.save,
      eventName: "Save",
      isPositive: false,
      isShot: false,
      isTeamEvent: false,
    });
    expect(assignDefinition(getDefinition(IDS.timeout))).toMatchObject({
      isTeamEvent: true,
    });
  });

  it.each([
    ["a goal", IDS.goal, "Goal"],
    // TTA has the same name for both sides of a goal.
    ["a conceded goal", IDS.goalConceded, "Goal"],
    ["an own goal", IDS.ownGoal, "Own Goal"],
  ])("clears the mark Lead→Goal of what becomes %s", (_name, id, eventName) => {
    expect(assignDefinition(getDefinition(id))).toMatchObject({
      eventDefinitionId: id,
      eventName,
      isLeadToGoal: false,
      leadsToEventId: null,
    });
  });

  it("forgets the goal together with the mark Lead→Goal", () => {
    expect(assignLeadToGoal(true)).toEqual({ isLeadToGoal: true });
    expect(assignLeadToGoal(false)).toEqual({
      isLeadToGoal: false,
      leadsToEventId: null,
    });
  });

  it("keeps an event with a protocol time in its period", () => {
    const locked = createDraftEvent(IDS.goal, "home", 5, 100, {
      isNormalizedTimeLocked: true,
      normalizedMatchTimeSec: 50,
    });

    expect(canMoveEvent(locked, { periodNumber: 1 })).toBe(true);
    expect(canMoveEvent(locked, { periodNumber: 2 })).toBe(false);
    expect(
      canMoveEvent(
        { ...locked, isNormalizedTimeLocked: false },
        { periodNumber: 2 },
      ),
    ).toBe(true);
  });

  it("moves an event to a seen moment, so its time is no estimate any more", () => {
    const event = createDraftEvent(IDS.goal, "home", 5, 100, {
      videoTimeSec: null,
      reviewReasons: [
        REVIEW_REASONS.outsideCoverage,
        "WEAK_ACTOR_MATCH",
        REVIEW_REASONS.interpolatedTime,
      ],
    });

    expect(assignMoment(event, MOMENT)).toEqual({
      periodNumber: 1,
      videoTimeSec: 42.5,
      eventTimestamp: MOMENT.timestamp,
      reviewReasons: ["WEAK_ACTOR_MATCH"],
    });
  });

  it.each([
    [null, null],
    [0, 0],
    [33.333333, 33.33],
    [66.666, 66.67],
    [1.005, 1],
    [-4, 0],
    [100.004, 100],
    [140, 100],
  ])("rounds the coordinate %s to %s", (value, expected) => {
    expect(roundCoordinate(value)).toBe(expected);
  });

  it("stores and removes both kinds of locations", () => {
    expect(assignLocation(12.3456, 101)).toEqual({
      locationX: 12.35,
      locationY: 100,
    });
    expect(assignShotLocation(null, null)).toEqual({
      shotLocationX: null,
      shotLocationY: null,
    });
  });
});

describe("new events", () => {
  const input = {
    teamSide: "guest",
    teamId: "guest-team",
    capColor: "blue",
    player: { lineupId: getLineupId("guest", 3), capNumber: 3 },
    isLeadToGoal: true,
    moment: MOMENT,
  } as const;

  it("are complete, reviewed and counted by the video", () => {
    const definition = getDefinition(IDS.steal);

    const event = createManualEvent({ ...input, definition });

    expect(event).toMatchObject({
      eventDefinitionId: IDS.steal,
      eventName: "Steal",
      source: "visual",
      teamSide: "guest",
      teamId: "guest-team",
      capColor: "blue",
      matchLineupId: getLineupId("guest", 3),
      resolvedCapNumber: 3,
      periodNumber: 1,
      videoTimeSec: 42.5,
      eventTimestamp: MOMENT.timestamp,
      isLeadToGoal: true,
      isNormalizedTimeLocked: false,
      needsReview: false,
      mirroredEventId: null,
    });
    expect(createManualEvent({ ...input, definition }).id).not.toBe(event.id);
  });

  it("never lead to a goal if they are one", () => {
    expect(
      createManualEvent({ ...input, definition: getDefinition(IDS.goal) }),
    ).toMatchObject({ isShot: true, isLeadToGoal: false });
  });
});

describe("time anchors", () => {
  it("are added, moved within their period and deleted", () => {
    const content = createContent();
    const anchor = createManualAnchor("StoppageStart", MOMENT);
    expect(anchor).toMatchObject({
      ...MOMENT,
      type: "StoppageStart",
      needsReview: false,
      stoppageReason: null,
    });

    const added = addAnchor(content, { ...anchor, needsReview: true });
    const moved = editAnchor(
      added,
      anchor.id,
      assignAnchorMoment({ ...MOMENT, periodNumber: 2, videoTimeSec: 50 }),
    );

    expect(moved.timeAnchors.at(-1)).toEqual({
      ...anchor,
      videoTimeSec: 50,
      needsReview: false,
    });
    expect(getIds(deleteAnchor(moved, anchor.id).timeAnchors)).toEqual(
      getIds(content.timeAnchors),
    );
  });
});
