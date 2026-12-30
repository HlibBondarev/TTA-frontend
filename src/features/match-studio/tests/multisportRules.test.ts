import { describe, expect, it } from "vitest";
import type {
  StudioDraftEvent,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import { getRestartTargets } from "../utils/deadTimeSkipUtils";
import { createEventLabeler } from "../utils/eventDefinitionRules";
import {
  applySuggestedGoalkeepers,
  isGoalkeeper,
  suggestGoalkeeper,
} from "../utils/lineupUtils";
import {
  validatePublishReadiness,
  type PublishContext,
} from "../utils/publishReadinessUtils";
import { buildPublishMatchStudioRequest } from "../utils/publishRequestUtils";
import {
  assignDefinition,
  assignLocation,
  assignShotLocation,
  createManualEvent,
  getDraftContent,
} from "../utils/reviewEditUtils";
import {
  createMatchRecord,
  createVideoMoment,
  getExclusionDurationSec,
  getPlayerStatus,
  indexPresences,
} from "../utils/rosterStatusUtils";
import {
  describeSpatialSync,
  findSpatialPartner,
  getPartnerChanges,
  placeEvent,
} from "../utils/spatialSyncUtils";
import {
  createAnalyzedProject,
  createAnchor,
  createDraft,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";
import {
  COURTBALL_DEFINITIONS,
  COURTBALL_IDS as IDS,
  COURTBALL_PAIRS,
  createCourtballEvent,
  createCourtballPair,
  createCourtballSnapshot,
  createLegacyCourtballSnapshot,
} from "./fixtures/syntheticSport";

/** The rules of the match with a sport that the code has never heard of. */

const SNAPSHOT = createCourtballSnapshot();
const PROJECT = createAnalyzedProject({
  studioSnapshot: SNAPSHOT,
  presences: createStartingPresences("home"),
});

const getDefinition = (id: string) => {
  const definition = COURTBALL_DEFINITIONS.find((item) => item.id === id);
  if (!definition) throw new Error(`Courtball has no event ${id}.`);
  return definition;
};

describe("spatial pairs of another sport", () => {
  const PLACE = { ...assignLocation(80, 35), ...assignShotLocation(62.5, 20) };

  it.each<[string, string, string, Partial<StudioDraftEvent>]>([
    [
      "both maps",
      IDS.basket,
      IDS.basketAgainst,
      { ...assignLocation(20, 65), ...assignShotLocation(62.5, 20) },
    ],
    [
      "only the shot map",
      IDS.longBasket,
      IDS.longBasketAgainst,
      assignShotLocation(62.5, 20),
    ],
    ["only the field", IDS.interception, IDS.badThrow, assignLocation(20, 65)],
    ["nothing", IDS.jumpWon, IDS.jumpLost, {}],
    ["nothing without a pair", IDS.pass, IDS.lostBall, {}],
  ])("share %s", (_what, homeId, guestId, expected) => {
    const [home, guest] = createCourtballPair(homeId, guestId, 100);

    expect(findSpatialPartner([home, guest], home, COURTBALL_PAIRS)).toBe(guest);
    expect(getPartnerChanges(home, guest, PLACE, COURTBALL_PAIRS)).toEqual(
      expected,
    );
    expect(getPartnerChanges(guest, home, PLACE, COURTBALL_PAIRS)).toEqual(
      expected,
    );
  });

  it("are placed together in the content of the review", () => {
    const [home, guest] = createCourtballPair(IDS.basket, IDS.basketAgainst, 100);
    const content = getDraftContent(createDraft({ events: [home, guest] }));

    const placed = placeEvent(content, guest, PLACE, home, COURTBALL_PAIRS);

    expect(placed.events).toEqual([
      { ...home, ...assignLocation(20, 65), ...assignShotLocation(62.5, 20) },
      { ...guest, ...PLACE },
    ]);
  });

  it.each<[string, string, "field" | "goal", RegExp]>([
    [IDS.basket, IDS.basketAgainst, "field", /^Basket Conceded #5 .* mirrored/],
    [IDS.basket, IDS.basketAgainst, "goal", /same shot location/],
    [IDS.longBasket, IDS.longBasketAgainst, "field", /its own field position/],
    [IDS.longBasket, IDS.longBasketAgainst, "goal", /same shot location/],
    [IDS.interception, IDS.lostBall, "goal", /its own shot location/],
    [IDS.jumpWon, IDS.jumpLost, "field", /never synced/],
    [IDS.pass, IDS.lostBall, "field", /its own position/],
  ])("are described by their rules (%s, %s, %s)", (homeId, guestId, map, text) => {
    const [event, partner] = createCourtballPair(homeId, guestId, 100);

    expect(
      describeSpatialSync({
        map,
        event,
        partner,
        pairs: COURTBALL_PAIRS,
        isEnabled: true,
        labelEvent: createEventLabeler(COURTBALL_DEFINITIONS),
      }),
    ).toMatch(text);
  });
});

describe("events of another sport that are close in time", () => {
  const find = (events: StudioDraftEvent[], event: StudioDraftEvent) =>
    findSpatialPartner(events, event, COURTBALL_PAIRS)?.id ?? null;
  const expectPairs = (
    events: StudioDraftEvent[],
    pairs: readonly (readonly [StudioDraftEvent, StudioDraftEvent | null])[],
  ) => {
    for (const order of [events, events.toReversed()]) {
      for (const [event, partner] of pairs) {
        expect(find(order, event)).toBe(partner?.id ?? null);
        if (partner) expect(find(order, partner)).toBe(event.id);
      }
    }
  };

  it("belong to the closest of all kinds that they may belong to", () => {
    const interception = createCourtballEvent(IDS.interception, "home", 4, 100);
    const lostBall = createCourtballEvent(IDS.lostBall, "guest", 5, 101.5);
    const badThrow = createCourtballEvent(IDS.badThrow, "guest", 6, 99.5);

    expectPairs(
      [interception, lostBall, badThrow],
      [
        [interception, badThrow],
        [lostBall, null],
      ],
    );
  });

  it("form a chain in which nobody is in two pairs", () => {
    const interception = createCourtballEvent(IDS.interception, "home", 4, 100);
    const lostBall = createCourtballEvent(IDS.lostBall, "guest", 5, 101);
    const rebound = createCourtballEvent(IDS.rebound, "home", 6, 101.4);

    expectPairs(
      [interception, lostBall, rebound],
      [
        [rebound, lostBall],
        [interception, null],
      ],
    );
  });

  it("prefer the earlier one if two are equally close", () => {
    const early = createCourtballEvent(IDS.lostBall, "guest", 5, 99);
    const interception = createCourtballEvent(IDS.interception, "home", 4, 100);
    const late = createCourtballEvent(IDS.badThrow, "guest", 6, 101);

    expectPairs(
      [late, interception, early],
      [
        [interception, early],
        [late, null],
      ],
    );
  });

  it("stay alone without a rule that allows to guess", () => {
    const won = createCourtballEvent(IDS.jumpWon, "home", 4, 100);
    const lost = createCourtballEvent(IDS.jumpLost, "guest", 5, 100);
    const basket = createCourtballEvent(IDS.basket, "home", 4, 200);
    const against = createCourtballEvent(IDS.basketAgainst, "guest", 5, 200);

    expectPairs(
      [won, lost, basket, against],
      [
        [won, null],
        [lost, null],
        [basket, null],
        [against, null],
      ],
    );
  });

  it("stay alone in an older project, which has no pairs", () => {
    const interception = createCourtballEvent(IDS.interception, "home", 4, 100);
    const lostBall = createCourtballEvent(IDS.lostBall, "guest", 5, 100);

    expect(
      findSpatialPartner([interception, lostBall], interception, []),
    ).toBeNull();
  });
});

describe("suspensions of another sport", () => {
  /** Home player 4 at a moment of the first period, whose play is not interrupted. */
  const getStatus = (
    timeSec: number,
    events: StudioDraftEvent[],
    snapshot: StudioSnapshot = SNAPSHOT,
  ) =>
    getPlayerStatus(
      createMatchRecord(
        snapshot,
        createDraft({
          events,
          timeAnchors: [
            createAnchor("PeriodStart", 1, 10),
            createAnchor("PeriodEnd", 1, 580),
          ],
        }),
      ),
      indexPresences([], snapshot),
      "home",
      getLineupId("home", 4),
      createVideoMoment(1, timeSec),
    ).kind;
  const suspension = createCourtballEvent(IDS.suspension, "home", 4, 200);
  const at205 = (definitionId: string, side: TeamSide) =>
    createCourtballEvent(definitionId, side, 6, 205);

  it("last as long as the definition of the foul says", () => {
    const short = createCourtballEvent(IDS.shortSuspension, "home", 4, 200);

    expect(getStatus(319.9, [suspension])).toBe("EXCLUDED");
    expect(getStatus(320, [suspension])).toBe("ACTIVE");
    expect(getStatus(259.9, [short])).toBe("EXCLUDED");
    expect(getStatus(260, [short])).toBe("ACTIVE");
  });

  it("are measured by the longest one that ends", () => {
    // The 300 seconds of an ejection are no time after which the player returns.
    expect(getExclusionDurationSec(COURTBALL_DEFINITIONS)).toBe(120);
  });

  it.each<[string, string, TeamSide, boolean]>([
    ["a goal of the opponent", IDS.longBasket, "guest", true],
    ["a goal that the own team lets in", IDS.basketAgainst, "home", true],
    ["an own goal", IDS.ownBasket, "home", true],
    ["a goal of the own team", IDS.basket, "home", false],
    ["an own goal of the opponent", IDS.ownBasket, "guest", false],
    ["a ball that is won", IDS.interception, "home", true],
    ["a ball that is won, by number", IDS.rebound, "home", true],
    ["a ball that the opponent loses", IDS.lostBall, "guest", true],
    ["a ball that the opponent loses, by number", IDS.badThrow, "guest", true],
    ["a ball that the opponent wins", IDS.interception, "guest", false],
    ["a ball that is lost", IDS.lostBall, "home", false],
    ["an event that does not decide who has the ball", IDS.pass, "home", false],
    ["the same, by number", IDS.jumpLost, "guest", false],
  ])("after %s (%s of %s): ended %s", (_case, id, side, isOver) => {
    expect(getStatus(210, [suspension, at205(id, side)])).toBe(
      isOver ? "ACTIVE" : "EXCLUDED",
    );
  });

  it("do not end by an event of an older project without a change of possession", () => {
    const snapshot = createLegacyCourtballSnapshot();

    expect(
      getStatus(210, [suspension, at205(IDS.interception, "home")], snapshot),
    ).toBe("EXCLUDED");
  });

  it("are not needed for an ejection, which never ends", () => {
    const ejection = createCourtballEvent(IDS.ejection, "home", 4, 200);

    expect(getStatus(579, [ejection])).toBe("DISQUALIFIED");
  });

  it("add up to the limit of personal fouls together with the other ones", () => {
    const fouls = [50, 60, 70].map((timeSec) =>
      createCourtballEvent(IDS.bodyFoul, "home", 4, timeSec),
    );

    expect(getStatus(65, fouls)).toBe("ACTIVE");
    expect(getStatus(71, fouls)).toBe("DISQUALIFIED");
    // This one has a duration but no impact on the personal fouls.
    const shortOnes = [50, 60, 70].map((timeSec) =>
      createCourtballEvent(IDS.shortSuspension, "home", 4, timeSec),
    );
    expect(getStatus(71, shortOnes)).toBe("EXCLUDED");
  });
});

describe("breaks of another sport", () => {
  const getReasons = (events: StudioDraftEvent[]) =>
    getRestartTargets([], events, COURTBALL_DEFINITIONS).map(({ id }) => id);
  const toTargets = (...events: StudioDraftEvent[]) =>
    getRestartTargets([], events, COURTBALL_DEFINITIONS);

  it("follow a goal of any value, once for both teams", () => {
    const pair = createCourtballPair(IDS.basket, IDS.basketAgainst, 100);
    const long = createCourtballEvent(IDS.longBasket, "guest", 5, 200);

    expect(getReasons([...pair, long])).toEqual([
      `protocol-${pair[0].id}`,
      `protocol-${long.id}`,
    ]);
  });

  it("follow a conceded goal whose scorer the draft leaves out", () => {
    const alone = createCourtballEvent(IDS.basketAgainst, "home", 4, 100);

    expect(getReasons([alone])).toEqual([`protocol-${alone.id}`]);
  });

  it("follow a conceded goal that is linked to something else", () => {
    const [pass, against] = createCourtballPair(IDS.pass, IDS.basketAgainst, 100);

    expect(getReasons([pass, against])).toEqual([`protocol-${against.id}`]);
  });

  it("follow an own goal and a break of a team", () => {
    const own = createCourtballEvent(IDS.ownBasket, "home", 4, 100);
    const teamBreak = createCourtballEvent(IDS.teamBreak, "guest", 5, 200);
    const [ownTarget, breakTarget] = toTargets(own, teamBreak);

    expect(ownTarget.id).toBe(`protocol-${own.id}`);
    expect(breakTarget.id).toBe(`protocol-${teamBreak.id}`);
    expect(ownTarget.label).toMatch(/goal/i);
    expect(breakTarget.label).toMatch(/timeout/i);
  });

  it("know a break of a team by the event or by its definition", () => {
    const byDefinition = createCourtballEvent(IDS.teamBreak, "home", 4, 100, {
      isTeamEvent: false,
    });
    const byEvent = createCourtballEvent(IDS.pass, "home", 4, 200, {
      isTeamEvent: true,
    });

    expect(getReasons([byDefinition, byEvent])).toHaveLength(2);
  });

  it("do not follow anything else", () => {
    expect(
      getReasons([
        createCourtballEvent(IDS.pass, "home", 4, 100),
        createCourtballEvent(IDS.suspension, "home", 4, 200),
        createCourtballEvent(IDS.pass, "home", 4, 300, {
          eventDefinitionId: "unknown",
        }),
      ]),
    ).toEqual([]);
  });
});

describe("publishing a match of another sport", () => {
  /** Home: 2 + 3 and 2 by an own goal. Guest: 3. */
  const events = [
    ...createCourtballPair(IDS.basket, IDS.basketAgainst, 50),
    createCourtballEvent(IDS.longBasket, "home", 4, 100),
    createCourtballEvent(IDS.ownBasket, "guest", 5, 150),
    ...createCourtballPair(IDS.longBasketAgainst, IDS.longBasket, 200),
  ];
  const getMessages = (
    scores: { homeScore: string; guestScore: string },
    list: StudioDraftEvent[] = events,
    mode: "dual_team" | "single_team" = "dual_team",
  ) => {
    const context: PublishContext = {
      matchFields: {
        ...scores,
        temperature: "",
        reviewVideoUrl: "",
        normalizeTime: true,
      },
      nowMs: Date.parse("2026-12-06T12:00:00Z"),
      isActionPending: false,
      isDraftLoading: false,
      draftError: null,
      isProjectDirty: false,
      substitutionWarningCount: 0,
    };
    const singleTeamSide = mode === "single_team" ? "home" : null;
    const { blockers, warnings } = validatePublishReadiness(
      {
        project: { ...PROJECT, mode, singleTeamSide },
        draft: createDraft({ events: list, mode, singleTeamSide }),
      },
      context,
    );
    return [...blockers, ...warnings].map(({ message }) => message);
  };

  it("adds up the points of the goals and of the own goals of the opponent", () => {
    expect(getMessages({ homeScore: "7", guestScore: "3" })).toEqual([]);
  });

  it("tells which score differs, in points and not in goals", () => {
    expect(getMessages({ homeScore: "3", guestScore: "1" })).toEqual([
      "The final score of Lions is 3, but the events in the list add up to 7.",
      "The final score of Sharks is 1, but the events in the list add up to 3.",
    ]);
  });

  it("does not count a conceded goal for anybody", () => {
    const list = [
      createCourtballEvent(IDS.basketAgainst, "guest", 5, 50),
      createCourtballEvent(IDS.longBasketAgainst, "home", 4, 60),
    ];

    expect(getMessages({ homeScore: "0", guestScore: "0" }, list)).toEqual([]);
  });

  it("only knows the goals of the own team if the other one is left out", () => {
    expect(
      getMessages({ homeScore: "5", guestScore: "9" }, events, "single_team"),
    ).toEqual([]);
  });

  it("does not let a goal lead to a goal, but everything else", () => {
    const pass = createCourtballEvent(IDS.pass, "home", 4, 90, {
      isLeadToGoal: true,
      leadsToEventId: events[2].id,
    });
    const goals = [IDS.basket, IDS.basketAgainst, IDS.ownBasket].map((id) =>
      createCourtballEvent(id, "home", 4, 95, { isLeadToGoal: true }),
    );
    const request = buildPublishMatchStudioRequest(
      { project: PROJECT, draft: createDraft({ events: [pass, ...goals] }) },
      {
        homeScore: null,
        guestScore: null,
        temperature: null,
        reviewVideoUrl: null,
        normalizeTime: true,
      },
    );

    expect(
      request.events?.map(({ isLeadToGoal }) => isLeadToGoal),
    ).toEqual([true, false, false, false]);
    expect(
      getMessages({ homeScore: "7", guestScore: "3" }, [...events, pass]),
    ).toEqual([]);
    expect(
      getMessages({ homeScore: "", guestScore: "" }, [goals[0]]).join(),
    ).toMatch(/goal/i);
  });
});

describe("review edits of another sport", () => {
  it.each([
    ["a goal", IDS.longBasket, false],
    ["a conceded goal", IDS.basketAgainst, false],
    ["an own goal", IDS.ownBasket, false],
    ["any other event", IDS.pass, undefined],
  ])("clear what led to a goal for %s", (_case, id, expected) => {
    const definition = getDefinition(id);

    expect(assignDefinition(definition).isLeadToGoal).toBe(expected);
    expect(assignDefinition(definition).eventName).toBe(definition.name);
  });

  it("create an event that led to a goal unless it is one", () => {
    const create = (id: string) =>
      createManualEvent({
        definition: getDefinition(id),
        teamSide: "home",
        teamId: SNAPSHOT.teams.home.id,
        capColor: "white",
        player: { lineupId: getLineupId("home", 4), capNumber: 4 },
        moment: {
          periodNumber: 1,
          videoTimeSec: 42.5,
          timestamp: "2026-12-05T10:00:42.500000Z",
        },
        isLeadToGoal: true,
      }).isLeadToGoal;

    expect(create(IDS.pass)).toBe(true);
    expect(create(IDS.longBasket)).toBe(false);
  });
});

describe("lineups of another sport", () => {
  const [first, second, third] = SNAPSHOT.homeLineup;

  it("may have no goalkeeper, so nobody is suggested", () => {
    expect(SNAPSHOT.homeLineup.some(isGoalkeeper)).toBe(false);
    expect(suggestGoalkeeper(SNAPSHOT, "home")).toBeUndefined();
    expect(applySuggestedGoalkeepers({}, [1, 2], SNAPSHOT)).toEqual(
      applySuggestedGoalkeepers({}, [1, 2], {
        ...SNAPSHOT,
        homeLineup: [],
        guestLineup: [],
      }),
    );
  });

  it("may have goalkeepers with any position", () => {
    const snapshot = createCourtballSnapshot({
      homeLineup: [
        first,
        { ...third, isGoalkeeper: true },
        { ...second, isGoalkeeper: true },
      ],
    });

    expect(suggestGoalkeeper(snapshot, "home")?.number).toBe(second.number);
  });

  it.each([undefined, null, false])(
    "do not know a goalkeeper if the flag is %s",
    (flag) => {
      expect(isGoalkeeper({ ...first, isGoalkeeper: flag })).toBe(false);
    },
  );
});
