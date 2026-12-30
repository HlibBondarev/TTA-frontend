import { describe, expect, it } from "vitest";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { createEventLabeler } from "../utils/eventDefinitionRules";
import {
  assignLocation,
  assignShotLocation,
  type ReviewContent,
} from "../utils/reviewEditUtils";
import {
  describeSpatialSync,
  findSpatialPartner,
  getPartnerChanges,
  placeEvent,
  type SpatialSyncInput,
} from "../utils/spatialSyncUtils";
import { createDraftEvent, createGoalPair } from "./fixtures/draftFixtures";
import {
  WATER_POLO_DEFINITIONS,
  WATER_POLO_EVENT_IDS as IDS,
  WATER_POLO_PAIRS,
} from "./fixtures/waterPoloCatalog";

const labelEvent = createEventLabeler(WATER_POLO_DEFINITIONS);

const findPartner = (
  events: readonly StudioDraftEvent[],
  event: StudioDraftEvent,
) => findSpatialPartner(events, event, WATER_POLO_PAIRS);

const getChanges = (
  event: StudioDraftEvent,
  partner: StudioDraftEvent,
  changes: Parameters<typeof getPartnerChanges>[2],
) => getPartnerChanges(event, partner, changes, WATER_POLO_PAIRS);

const describeSync = (
  input: Omit<SpatialSyncInput, "pairs" | "labelEvent">,
) => describeSpatialSync({ ...input, pairs: WATER_POLO_PAIRS, labelEvent });

/** The same action as the home and as the guest team sees it. */
const createPair = (
  homeDefinitionId: string,
  guestDefinitionId: string,
  guestChanges: Partial<StudioDraftEvent> = {},
): [home: StudioDraftEvent, guest: StudioDraftEvent] => {
  const home = createDraftEvent(homeDefinitionId, "home", 4, 100);
  const guest = createDraftEvent(guestDefinitionId, "guest", 5, 100);
  return [
    { ...home, mirroredEventId: guest.id },
    { ...guest, mirroredEventId: home.id, ...guestChanges },
  ];
};

const SHOT_PAIRS: [string, string, string][] = [
  ["Goal and Goal Conceded", IDS.goal, IDS.goalConceded],
  ["Shot on Goal and Save", IDS.shotOnGoal, IDS.save],
  ["Weak Shot on Goal and Save", IDS.weakShotOnGoal, IDS.save],
  ["Penalty Missed and Save", IDS.penaltyMissed, IDS.save],
];
const OTHER_PAIRS: [string, string, string][] = [
  ["Penalty Committed and Earned", IDS.penaltyCommitted, IDS.penaltyEarned],
  ["Exclusion and Exclusion Earned", IDS.exclusion, IDS.exclusionEarned],
  ["Sprint Won and Lost", IDS.sprintWon, IDS.sprintLost],
  ["Turnover and Steal", IDS.turnover, IDS.steal],
];

describe("partner of an event", () => {
  const steal = createDraftEvent(IDS.steal, "home", 4, 100);
  const createTurnover = (
    videoTimeSec: number,
    changes: Partial<StudioDraftEvent> = {},
  ) => createDraftEvent(IDS.turnover, "guest", 5, videoTimeSec, changes);

  it("is the linked event of the other team, however late it is", () => {
    const [goal, conceded] = createGoalPair(4, 100);
    const late = { ...conceded, videoTimeSec: 160 };

    expect(findPartner([goal, late], goal)).toBe(late);
    expect(findPartner([goal, late], late)).toBe(goal);
  });

  it("is never an event of the same team", () => {
    const [goal, conceded] = createGoalPair(4, 100);
    const wrong: StudioDraftEvent = { ...conceded, teamSide: "home" };

    expect(findPartner([goal, wrong], goal)).toBeNull();
  });

  it("does not exist if the link leads nowhere", () => {
    const [goal] = createGoalPair(4, 100);

    expect(findPartner([goal], goal)).toBeNull();
  });

  it("is the closest turnover of a steal, and the other way round", () => {
    const far = createTurnover(98.2);
    const close = createTurnover(101);
    const events = [far, steal, close];

    expect(findPartner(events, steal)).toBe(close);
    expect(findPartner(events, close)).toBe(steal);
  });

  it("prefers a link to a closer moment", () => {
    const close = createTurnover(100);
    const linked = createTurnover(101.5, { mirroredEventId: steal.id });
    const linkedSteal = { ...steal, mirroredEventId: linked.id };

    expect(findPartner([linkedSteal, close, linked], linkedSteal)).toBe(
      linked,
    );
  });

  it.each([
    [98, true],
    [102, true],
    [97.99, false],
    [102.01, false],
  ])("is at most two seconds away: %d (%s)", (videoTimeSec, isPartner) => {
    const turnover = createTurnover(videoTimeSec);

    expect(findPartner([steal, turnover], steal)).toBe(
      isPartner ? turnover : null,
    );
  });

  it.each<[string, StudioDraftEvent]>([
    ["of the same team", createTurnover(100, { teamSide: "home" })],
    ["of another period", createTurnover(100, { periodNumber: 2 })],
    ["that the video does not show", createTurnover(100, { videoTimeSec: null })],
    ["that has another partner", createTurnover(100, { mirroredEventId: "x" })],
    ["with another meaning", createDraftEvent(IDS.badPass, "guest", 5, 100)],
  ])("is no turnover %s", (_name, event) => {
    expect(findPartner([steal, event], steal)).toBeNull();
  });

  it("is a turnover that is linked back to the steal", () => {
    const turnover = createTurnover(101, { mirroredEventId: steal.id });

    expect(findPartner([steal, turnover], steal)).toBe(turnover);
  });

  it("is only found by time if both are the closest to each other", () => {
    const laterSteal = createDraftEvent(IDS.steal, "home", 6, 101);
    const turnover = createTurnover(101);
    const events = [steal, laterSteal, turnover];

    expect(findPartner(events, steal)).toBeNull();
    expect(findPartner(events, laterSteal)).toBe(turnover);
    expect(findPartner(events, turnover)).toBe(laterSteal);
  });

  it("does not depend on the order of the list if two are equally close", () => {
    const turnover = createTurnover(101);
    const laterSteal = createDraftEvent(IDS.steal, "home", 6, 102);
    const twinSteal = { ...steal, id: `${steal.id}-twin` };

    for (const events of [
      [twinSteal, laterSteal, steal, turnover],
      [turnover, steal, laterSteal, twinSteal],
    ]) {
      // The earlier one wins, and then the first id.
      expect(findPartner(events, turnover)).toBe(steal);
      expect(findPartner(events, steal)).toBe(turnover);
      expect(findPartner(events, laterSteal)).toBeNull();
      expect(findPartner(events, twinSteal)).toBeNull();
    }
  });

  it("stays the linked one if an event without a link is closer", () => {
    const turnover = createTurnover(101, { mirroredEventId: steal.id });
    const closerSteal = createDraftEvent(IDS.steal, "home", 6, 101);
    const events = [closerSteal, steal, turnover];

    expect(findPartner(events, turnover)).toBe(steal);
    expect(findPartner(events, steal)).toBe(turnover);
    expect(findPartner(events, closerSteal)).toBeNull();
  });

  it("is only looked up by time for steals and turnovers with a time", () => {
    const unseen = { ...steal, videoTimeSec: null };
    const exclusion = createDraftEvent(IDS.exclusion, "home", 4, 100);
    const earned = createDraftEvent(IDS.exclusionEarned, "guest", 5, 100);

    expect(findPartner([unseen, createTurnover(100)], unseen)).toBeNull();
    expect(findPartner([exclusion, earned], exclusion)).toBeNull();
  });
});

describe("place of the partner on the field", () => {
  it.each([...SHOT_PAIRS, ...OTHER_PAIRS])(
    "is mirrored for %s, in both directions",
    (_name, homeId, guestId) => {
      const [home, guest] = createPair(homeId, guestId);
      const changes = assignLocation(30, 12.5);
      const mirrored = { locationX: 70, locationY: 87.5 };

      expect(getChanges(home, guest, changes)).toEqual(mirrored);
      expect(getChanges(guest, home, changes)).toEqual(mirrored);
    },
  );

  it("is cleared together with the other one", () => {
    const [home, guest] = createPair(IDS.sprintWon, IDS.sprintLost);

    expect(getChanges(home, guest, assignLocation(null, null))).toEqual({
      locationX: null,
      locationY: null,
    });
  });

  it("adds up to exactly 100 for every place that can be stored", () => {
    const [home, guest] = createPair(IDS.goal, IDS.goalConceded);
    const wrong: number[] = [];
    for (let hundredths = 0; hundredths <= 10_000; hundredths += 1) {
      const value = hundredths / 100;
      const { locationX, locationY } = getChanges(
        home,
        guest,
        assignLocation(value, 100 - value),
      );
      const isExact =
        value + (locationX ?? Number.NaN) === 100 && locationY === value;
      if (!isExact) wrong.push(value);
    }

    expect(wrong).toEqual([]);
  });

  it("is rounded and kept on the field before it is mirrored", () => {
    const [home, guest] = createPair(IDS.goal, IDS.goalConceded);

    expect(
      getChanges(home, guest, { locationX: 33.33333, locationY: 120 }),
    ).toEqual({ locationX: 66.67, locationY: 0 });
  });

  it.each([
    ["Shot Blocked and Field Block", IDS.shotBlocked, IDS.fieldBlock],
    ["Exclusion and Steal", IDS.exclusion, IDS.steal],
    ["two events of the same kind", IDS.save, IDS.save],
  ])("is never changed for %s", (_name, homeId, guestId) => {
    const [home, guest] = createPair(homeId, guestId, { isShot: true });
    const changes = { ...assignLocation(30, 40), ...assignShotLocation(1, 2) };

    expect(getChanges(home, guest, changes)).toEqual({});
    expect(getChanges(guest, home, changes)).toEqual({});
  });
});

describe("place of the partner on the shot map", () => {
  it.each(SHOT_PAIRS)("is the same for %s", (_name, homeId, guestId) => {
    const [home, guest] = createPair(homeId, guestId, { isShot: true });
    const shooter = { ...home, isShot: true };
    const changes = assignShotLocation(30, 12.5);

    expect(getChanges(shooter, guest, changes)).toEqual(changes);
    expect(getChanges(guest, shooter, changes)).toEqual(changes);
  });

  it.each(OTHER_PAIRS)("does not exist for %s", (_name, homeId, guestId) => {
    const [home, guest] = createPair(homeId, guestId, { isShot: true });

    expect(getChanges(home, guest, assignShotLocation(1, 2))).toEqual({});
  });

  it("is not stored for a partner that is no shot, but can be cleared", () => {
    const [home, save] = createPair(IDS.shotOnGoal, IDS.save);
    const placed = { ...save, shotLocationY: 5 };
    const cleared = assignShotLocation(null, null);

    expect(getChanges(home, save, assignShotLocation(1, 2))).toEqual({});
    expect(getChanges(home, placed, assignShotLocation(1, 2))).toEqual(
      {},
    );
    expect(getChanges(home, save, cleared)).toEqual({});
    expect(getChanges(home, placed, cleared)).toEqual(cleared);
    expect(
      getChanges(home, { ...save, isShot: true }, cleared),
    ).toEqual(cleared);
  });
});

describe("placeEvent", () => {
  const [goal, conceded] = createGoalPair(4, 100);
  const content: ReviewContent = {
    events: [goal, conceded],
    timeAnchors: [],
    matchFields: {
      homeScore: "",
      guestScore: "",
      temperature: "",
      reviewVideoUrl: "",
      normalizeTime: true,
    },
  };
  const getPlaces = ({ events }: ReviewContent) =>
    events.map(({ locationX, locationY }) => [locationX, locationY]);

  it("places both events at once", () => {
    const placed = placeEvent(
      content,
      goal,
      assignLocation(30, 40),
      conceded,
      WATER_POLO_PAIRS,
    );

    expect(getPlaces(placed)).toEqual([
      [30, 40],
      [70, 60],
    ]);
  });

  it("keeps a steal and its turnover together when another steal is placed", () => {
    const early = createDraftEvent(IDS.steal, "home", 4, 100);
    const late = createDraftEvent(IDS.steal, "home", 6, 101);
    const turnover = createDraftEvent(IDS.turnover, "guest", 5, 101);
    const place = (
      current: ReviewContent,
      { id }: StudioDraftEvent,
      x: number,
      y: number,
    ) => {
      const event = current.events.find((item) => item.id === id);
      if (!event) throw new Error("The event is missing.");
      const partner = findPartner(current.events, event);
      return placeEvent(
        current,
        event,
        assignLocation(x, y),
        partner,
        WATER_POLO_PAIRS,
      );
    };
    const start = { ...content, events: [early, late, turnover] };

    const paired = place(start, late, 30, 40);
    expect(getPlaces(paired)).toEqual([
      [null, null],
      [30, 40],
      [70, 60],
    ]);
    const withEarly = place(paired, early, 10, 20);
    expect(getPlaces(withEarly)).toEqual([
      [10, 20],
      [30, 40],
      [70, 60],
    ]);
    const moved = place(withEarly, turnover, 55, 45);

    expect(getPlaces(moved)).toEqual([
      [10, 20],
      [45, 55],
      [55, 45],
    ]);
  });

  it("gives a save the place of a weak shot on both maps at once", () => {
    const [shot, save] = createPair(IDS.weakShotOnGoal, IDS.save).map(
      (event) => ({ ...event, isShot: true }),
    );
    const changes = {
      ...assignLocation(80, 35),
      ...assignShotLocation(62.5, 20),
    };
    const place = (event: StudioDraftEvent, partner: StudioDraftEvent) =>
      placeEvent(
        { ...content, events: [shot, save] },
        event,
        changes,
        partner,
        WATER_POLO_PAIRS,
      ).events;
    const mirrored = { ...changes, ...assignLocation(20, 65) };

    expect(place(shot, save)).toEqual([
      { ...shot, ...changes },
      { ...save, ...mirrored },
    ]);
    expect(place(save, shot)).toEqual([
      { ...shot, ...mirrored },
      { ...save, ...changes },
    ]);
  });

  it("leaves the other team alone without a partner", () => {
    const placed = placeEvent(
      content,
      goal,
      assignLocation(30, 40),
      null,
      WATER_POLO_PAIRS,
    );

    expect(getPlaces(placed)).toEqual([
      [30, 40],
      [null, null],
    ]);
  });
});

describe("message about the partner", () => {
  const [goal, conceded] = createGoalPair(4, 100);
  const [blocked, block] = createPair(IDS.shotBlocked, IDS.fieldBlock);
  const [exclusion, steal] = createPair(IDS.exclusion, IDS.steal);
  const shotConceded = { ...conceded, isShot: true };

  it.each([
    ["field", conceded, true, /^Goal Conceded #1 .*mirrored position\.$/],
    ["field", conceded, false, /^Goal Conceded #1 .*will not be updated\.$/],
    ["goal", shotConceded, true, /^Goal Conceded #1 .*same shot location\.$/],
    ["goal", shotConceded, false, /will not be updated\.$/],
    ["goal", conceded, true, /is no shot in this match/],
    ["field", null, true, /^The other team has no paired event\.$/],
  ] as const)("on the %s map (%#)", (map, partner, isEnabled, expected) => {
    expect(describeSync({ map, event: goal, partner, isEnabled })).toMatch(
      expected,
    );
  });

  it.each(["field", "goal"] as const)(
    "says that both ends of a block stay independent on the %s map",
    (map) => {
      expect(
        describeSync({ map, event: blocked, partner: block, isEnabled: true }),
      ).toBe(
        "Field Block #5 of the other team is never synced: the positions of these two events are independent.",
      );
      expect(
        describeSync({ map, event: block, partner: blocked, isEnabled: true }),
      ).toMatch(/^Shot Blocked #4 of the other team is never synced/);
    },
  );

  it("names a partner whose place has nothing to do with the event", () => {
    expect(
      describeSync({
        map: "field",
        event: exclusion,
        partner: steal,
        isEnabled: true,
      }),
    ).toBe("Steal #5 of the other team keeps its own position.");
  });
});
