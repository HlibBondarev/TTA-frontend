import { describe, expect, it } from "vitest";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioPresence,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  createMatchRecord,
  createVideoMoment,
  findCurrentVisualHints,
  findSubstitutionWarnings,
  getExclusionDurationSec,
  getPlayerStatus,
  hasPresences,
  indexPresences,
  mergeSubstitutionWarnings,
  type PlayerStatus,
} from "../utils/rosterStatusUtils";
import {
  createAnchor,
  createDefinitions,
  createDraft,
  createDraftEvent,
  createMatchSnapshot,
  createPresence,
  createStartingPresences,
  createVisualHint,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";
import { WATER_POLO_EVENT_IDS as IDS } from "./fixtures/waterPoloCatalog";

interface Scenario {
  events?: StudioDraftEvent[];
  presences?: StudioPresence[];
  snapshot?: StudioSnapshot;
  draft?: Partial<StudioAnalysisDraft>;
}

const ACTIVE = { kind: "ACTIVE" };
const ON_BENCH = { kind: "ON_BENCH" };
const excluded = (remainingSec: number) => ({
  kind: "EXCLUDED",
  remainingSec: expect.closeTo(remainingSec, 3),
});

/** Home player 4 at a moment of the first period, unless told otherwise. */
const getStatus = (
  timeSec: number,
  {
    events = [],
    presences = [],
    snapshot = createMatchSnapshot(),
    draft,
  }: Scenario,
  {
    side = "home",
    cap = 4,
    period = 1,
  }: {
    side?: TeamSide;
    cap?: number;
    period?: number;
  } = {},
): PlayerStatus =>
  getPlayerStatus(
    createMatchRecord(snapshot, createDraft({ events, ...draft })),
    indexPresences(presences, snapshot),
    side,
    getLineupId(side, cap),
    createVideoMoment(period, timeSec),
  );

const getWarnings = ({
  events = [],
  presences = [],
  snapshot = createMatchSnapshot(),
  draft: changes,
}: Scenario) => {
  const draft = createDraft({ events, ...changes });
  const index = indexPresences(presences, snapshot);
  return findSubstitutionWarnings(
    snapshot,
    draft,
    createMatchRecord(snapshot, draft),
    index,
  );
};

const withExclusion = (penaltyDurationSeconds: number | null, foulImpact = 1) =>
  createMatchSnapshot({
    eventDefinitions: createDefinitions({
      [IDS.exclusion]: { penaltyDurationSeconds, foulImpact },
    }),
  });

const EXCLUSION = createDraftEvent(IDS.exclusion, "home", 4, 200);

describe("length of an exclusion", () => {
  it.each([
    [18, 1, 18],
    [15, 1, 15],
    [null, 1, 18],
    // Whoever is disqualified does not return, whatever the definition says.
    [240, 2, 18],
    [240, "DisqualificationNoSub", 18],
  ])(
    "with a penalty of %j seconds and the foul impact %j is %d seconds",
    (penaltyDurationSeconds, foulImpact, expected) => {
      const definitions = createDefinitions({
        [IDS.exclusion]: { penaltyDurationSeconds, foulImpact },
        [IDS.redCard]: { penaltyDurationSeconds: 240 },
      });

      expect(getExclusionDurationSec(definitions)).toBe(expected);
    },
  );

  it("is 18 seconds at most if no definition has a duration", () => {
    expect(getExclusionDurationSec([])).toBe(18);
  });

  it.each([
    ["has no duration", withExclusion(null)],
    ["is not known", createMatchSnapshot({ eventDefinitions: [] })],
  ])("does not exist for a foul that %s", (_case, snapshot) => {
    expect(getStatus(205, { events: [EXCLUSION], snapshot })).toEqual(ACTIVE);
  });

  it.each([
    [18, 217.9, 218],
    [15, 214.9, 215],
    [22, 221.9, 222],
  ])(
    "lets a player with a penalty of %j seconds return in time",
    (penaltyDurationSeconds, lastSec, returnSec) => {
      const scenario = {
        events: [EXCLUSION],
        snapshot: withExclusion(penaltyDurationSeconds),
      };

      expect(getStatus(200, scenario)).toEqual(ACTIVE);
      expect(getStatus(lastSec, scenario)).toEqual(excluded(0.1));
      expect(getStatus(returnSec, scenario)).toEqual(ACTIVE);
    },
  );

  it("only counts play time", () => {
    // Ten seconds are served when the goal stops the game from 100 to 160 seconds.
    const events = [createDraftEvent(IDS.exclusion, "home", 4, 90)];

    expect(getStatus(95, { events })).toEqual(excluded(13));
    expect(getStatus(100, { events })).toEqual(excluded(8));
    expect(getStatus(130, { events })).toEqual(excluded(8));
    expect(getStatus(167.9, { events })).toEqual(excluded(0.1));
    expect(getStatus(168, { events })).toEqual(ACTIVE);
  });

  it("counts all the time of a period without stoppages", () => {
    const timeAnchors = [
      createAnchor("PeriodStart", 1, 10),
      createAnchor("PeriodEnd", 1, 580),
    ];

    expect(
      getStatus(205, { events: [EXCLUSION], draft: { timeAnchors } }),
    ).toEqual(excluded(13));
  });

  it("lasts as long as the game does not go on", () => {
    const timeAnchors = [
      createAnchor("PeriodStart", 1, 10),
      createAnchor("StoppageStart", 1, 205),
      createAnchor("PeriodEnd", 1, 580),
    ];

    expect(
      getStatus(500, { events: [EXCLUSION], draft: { timeAnchors } }),
    ).toEqual(excluded(13));
  });

  it("is unknown without the clock of the period, which excludes nobody", () => {
    const timeAnchors = [createAnchor("PeriodStart", 1, 10)];

    expect(
      getStatus(205, { events: [EXCLUSION], draft: { timeAnchors } }),
    ).toEqual(ACTIVE);
  });

  it("ends with the period", () => {
    const events = [createDraftEvent(IDS.exclusion, "home", 4, 575)];

    expect(getStatus(578, { events })).toEqual(excluded(15));
    expect(getStatus(621, { events }, { period: 2 })).toEqual(ACTIVE);
  });
});

describe("early end of an exclusion", () => {
  it.each<[string, StudioDraftEvent]>([
    ["a goal of the opponent", createDraftEvent(IDS.goal, "guest", 2, 205)],
    ["a conceded goal", createDraftEvent(IDS.goalConceded, "home", 1, 205)],
    ["an own goal", createDraftEvent(IDS.ownGoal, "home", 5, 205)],
    ["a steal of the team", createDraftEvent(IDS.steal, "home", 5, 205)],
    ["a turnover", createDraftEvent(IDS.turnover, "guest", 5, 205)],
    ["an offensive foul", createDraftEvent(IDS.offensiveFoul, "guest", 5, 205)],
    ["a bad pass", createDraftEvent(IDS.badPass, "guest", 5, 205)],
    ["a ball under water", createDraftEvent(IDS.ballUnder, "guest", 5, 205)],
    ["a sprint that was won", createDraftEvent(IDS.sprintWon, "home", 5, 205)],
    ["a sprint that was lost", createDraftEvent(IDS.sprintLost, "guest", 5, 205)],
  ])("comes after %s", (_case, event) => {
    const events = [EXCLUSION, event];

    // What happens at a moment only counts for later ones.
    expect(getStatus(205, { events })).toEqual(excluded(13));
    expect(getStatus(205.1, { events })).toEqual(ACTIVE);
  });

  it.each<[string, StudioDraftEvent]>([
    ["a save", createDraftEvent(IDS.save, "home", 1, 205)],
    [
      "a blocked shot",
      createDraftEvent(IDS.shotBlocked, "guest", 5, 205),
    ],
    [
      "a missed shot",
      createDraftEvent(IDS.missedShot, "guest", 5, 205),
    ],
    ["a goal of the same team", createDraftEvent(IDS.goal, "home", 5, 205)],
    ["a steal of the attackers", createDraftEvent(IDS.steal, "guest", 5, 205)],
    [
      "a turnover of the defenders",
      createDraftEvent(IDS.turnover, "home", 5, 205),
    ],
    [
      "an offensive foul of the defenders",
      createDraftEvent(IDS.offensiveFoul, "home", 5, 205),
    ],
    [
      "a bad pass of the defenders",
      createDraftEvent(IDS.badPass, "home", 5, 205),
    ],
    [
      "a ball under water of the defenders",
      createDraftEvent(IDS.ballUnder, "home", 5, 205),
    ],
  ])("does not come after %s", (_case, event) => {
    expect(getStatus(210, { events: [EXCLUSION, event] })).toEqual(excluded(8));
  });

  it("does not come with a change of possession at the same moment", () => {
    const steal = createDraftEvent(IDS.steal, "home", 5, 200);

    expect(getStatus(210, { events: [EXCLUSION, steal] })).toEqual(excluded(8));
    expect(getStatus(210, { events: [steal, EXCLUSION] })).toEqual(excluded(8));
  });

  it("comes with a goal of the opponent at the same moment", () => {
    const goal = createDraftEvent(IDS.goal, "guest", 2, 200);

    expect(getStatus(210, { events: [goal, EXCLUSION] })).toEqual(ACTIVE);
  });

  it.each([
    ["before the exclusion", createDraftEvent(IDS.steal, "home", 5, 195)],
    [
      "in another period",
      createDraftEvent(IDS.steal, "home", 5, 205, { periodNumber: 2 }),
    ],
  ])("does not come with a change of possession %s", (_case, steal) => {
    expect(getStatus(210, { events: [EXCLUSION, steal] })).toEqual(excluded(8));
  });

  it("does not shorten a later exclusion of the same player", () => {
    const events = [
      EXCLUSION,
      createDraftEvent(IDS.steal, "home", 5, 205),
      createDraftEvent(IDS.exclusion, "home", 4, 207),
    ];

    expect(getStatus(206, { events })).toEqual(ACTIVE);
    expect(getStatus(210, { events })).toEqual(excluded(15));
  });

  it("only concerns the team that is a man down", () => {
    const events = [
      createDraftEvent(IDS.exclusion, "guest", 4, 200),
      createDraftEvent(IDS.steal, "home", 5, 205),
    ];

    expect(getStatus(210, { events }, { side: "guest" })).toEqual(excluded(8));
  });

  it("also comes with a change that the recording does not show", () => {
    const hiddenSteal = createDraftEvent(IDS.steal, "home", 5, 205, {
      videoTimeSec: null,
    });

    expect(getStatus(206, { events: [EXCLUSION, hiddenSteal] })).toEqual(
      ACTIVE,
    );
  });
});

describe("disqualification", () => {
  const RED_CARD = createDraftEvent(IDS.redCard, "home", 4, 300);

  it("starts right after a red card and lasts for the match", () => {
    const events = [RED_CARD];
    const disqualified = { kind: "DISQUALIFIED", dqVideoTimeSec: 300 };

    expect(getStatus(300, { events })).toEqual(ACTIVE);
    expect(getStatus(300.1, { events })).toEqual(disqualified);
    expect(getStatus(700, { events }, { period: 2 })).toEqual(disqualified);
  });

  it.each([
    [2, "DISQUALIFIED"],
    [3, "DISQUALIFIED"],
    ["DisqualificationWithSub", "DISQUALIFIED"],
    ["DisqualificationNoSub", "DISQUALIFIED"],
    [0, "ACTIVE"],
    [1, "ACTIVE"],
    ["PersonalFoul", "ACTIVE"],
  ])("follows from the foul impact %j: %s", (foulImpact, expected) => {
    const snapshot = createMatchSnapshot({
      eventDefinitions: createDefinitions({
        [IDS.penaltyCommitted]: { foulImpact },
      }),
    });
    const events = [createDraftEvent(IDS.penaltyCommitted, "home", 4, 300)];

    expect(getStatus(310, { events, snapshot }).kind).toBe(expected);
  });

  it("does not follow from the name of an event but from its foul impact", () => {
    const snapshot = createMatchSnapshot({
      eventDefinitions: createDefinitions({ [IDS.redCard]: { foulImpact: 1 } }),
    });

    expect(getStatus(310, { events: [RED_CARD], snapshot })).toEqual(ACTIVE);
  });

  const FOULS = [
    createDraftEvent(IDS.exclusion, "home", 4, 50),
    createDraftEvent(IDS.penaltyCommitted, "home", 4, 400),
    createDraftEvent(IDS.exclusion, "home", 4, 500),
  ];

  it("follows from the third exclusion or penalty foul", () => {
    expect(getStatus(450, { events: FOULS })).toEqual(ACTIVE);
    expect(getStatus(500, { events: FOULS })).toEqual(ACTIVE);
    expect(getStatus(500.1, { events: FOULS })).toEqual({
      kind: "DISQUALIFIED",
      dqVideoTimeSec: 500,
    });
    // The order of the list does not matter.
    expect(getStatus(500.1, { events: FOULS.toReversed() }).kind).toBe(
      "DISQUALIFIED",
    );
  });

  it.each([
    [2, "DISQUALIFIED"],
    [4, "ACTIVE"],
    [null, "ACTIVE"],
  ])(
    "respects a limit of %j personal fouls: %s",
    (maxPersonalFouls, expected) => {
      const { sportConfiguration } = createMatchSnapshot();
      const snapshot = createMatchSnapshot({
        sportConfiguration: { ...sportConfiguration, maxPersonalFouls },
      });

      expect(getStatus(560, { events: FOULS, snapshot }).kind).toBe(expected);
    },
  );

  it("estimates when a foul happened that the recording does not show", () => {
    const events = [{ ...RED_CARD, videoTimeSec: null }];

    expect(getStatus(310, { events })).toEqual({
      kind: "DISQUALIFIED",
      dqVideoTimeSec: 300,
    });
  });

  it("does not follow from fouls of unknown players or of the whole team", () => {
    const events = [
      createDraftEvent(IDS.redCard, "home", null, 300),
      createDraftEvent(IDS.redCard, "home", 4, 310, { isTeamEvent: true }),
    ];

    expect(getStatus(320, { events })).toEqual(ACTIVE);
  });
});

describe("players on the bench", () => {
  const presences = [
    ...createStartingPresences("home", [1, 2]),
    createPresence("home", 4, 10, 200),
  ];

  it("are those without a presence, whose ends belong to it", () => {
    expect(getStatus(200, { presences })).toEqual(ACTIVE);
    expect(getStatus(200.1, { presences })).toEqual(ON_BENCH);
    expect(getStatus(100, { presences }, { cap: 5 })).toEqual(ON_BENCH);
  });

  it("are unknown for a team and a period without presences", () => {
    expect(getStatus(100, { presences }, { side: "guest" })).toEqual(ACTIVE);
    expect(getStatus(700, { presences }, { period: 2 })).toEqual(ACTIVE);
  });

  it("are not found by the presences of unknown players", () => {
    const stranger = {
      ...createPresence("home", 1, 10, 580),
      matchLineupId: "x",
    };
    const index = indexPresences([stranger], createMatchSnapshot());

    expect(hasPresences(index, "home", 1)).toBe(false);
  });

  it("are shown as excluded or disqualified first", () => {
    const events = [createDraftEvent(IDS.exclusion, "home", 4, 199)];

    expect(getStatus(201, { events, presences })).toEqual(excluded(16));
  });
});

describe("findSubstitutionWarnings", () => {
  const presences = createStartingPresences("home");
  const goalFromBench = createDraftEvent(IDS.goal, "home", 8, 400, {
    actionCode: "Г",
  });

  it("reports a player of the protocol who was on the bench", () => {
    expect(getWarnings({ events: [goalFromBench], presences })).toEqual([
      {
        eventId: goalFromBench.id,
        teamSide: "home",
        matchLineupId: getLineupId("home", 8),
        capNumber: 8,
        periodNumber: 1,
        videoTimeSec: 400,
        actionCode: "Г",
        reason: "ON_BENCH",
        message:
          "The protocol records 'Goal' of cap 8 (home) at 400.0s, but the player is on the bench by the entered presences. The camera may have missed a substitution.",
      },
    ]);
  });

  it("clears the warning as soon as the substitution is entered", () => {
    const corrected = [...presences, createPresence("home", 8, 390, 580)];

    expect(
      getWarnings({ events: [goalFromBench], presences: corrected }),
    ).toEqual([]);
  });

  it("reports excluded and disqualified players", () => {
    const events = [
      EXCLUSION,
      createDraftEvent(IDS.goal, "home", 4, 210),
      createDraftEvent(IDS.redCard, "home", 5, 300),
      createDraftEvent(IDS.goal, "home", 5, 420),
    ];

    expect(getWarnings({ events, presences })).toMatchObject([
      { capNumber: 4, reason: "EXCLUDED", videoTimeSec: 210 },
      { capNumber: 5, reason: "DISQUALIFIED", videoTimeSec: 420 },
    ]);
  });

  it.each([
    ["17 seconds later, although the video shows 30", 230, 117, ["EXCLUDED"]],
    ["18 seconds later, although the video shows 10", 210, 118, []],
  ])(
    "trusts the game clock of the protocol first: %s",
    (_case, videoTimeSec, normalizedMatchTimeSec, reasons) => {
      const events = [
        { ...EXCLUSION, normalizedMatchTimeSec: 100 },
        createDraftEvent(IDS.goal, "home", 4, videoTimeSec, {
          normalizedMatchTimeSec,
        }),
      ];

      expect(
        getWarnings({ events, presences }).map(({ reason }) => reason),
      ).toEqual(reasons);
    },
  );

  it("knows the order of events that are a microsecond apart", () => {
    const goal = createDraftEvent(IDS.goal, "home", 4, 200, {
      eventTimestamp: "2026-12-05T10:03:20.000001Z",
    });

    expect(getWarnings({ events: [goal, EXCLUSION], presences })).toMatchObject(
      [{ eventId: goal.id, reason: "EXCLUDED" }],
    );
  });

  it.each<[string, Partial<StudioDraftEvent>]>([
    ["what only the video shows", { source: "visual" }],
    ["the event of the other team", { source: "protocol_mirrored" }],
    ["an event of the whole team", { isTeamEvent: true }],
    ["what the recording does not show", { videoTimeSec: null }],
    ["an event without a player", { matchLineupId: null }],
    [
      "a player whom the protocol does not name",
      { reviewReasons: ["PROTOCOL_PLAYER_UNRESOLVED"] },
    ],
    ["a period without entered players", { periodNumber: 2 }],
  ])("ignores %s", (_case, changes) => {
    const events = [{ ...goalFromBench, ...changes }];

    expect(getWarnings({ events, presences })).toEqual([]);
  });

  it("describes an event without an action code or a known player", () => {
    const events = [
      { ...goalFromBench, actionCode: null, matchLineupId: "x" },
      {
        ...goalFromBench,
        actionCode: null,
        matchLineupId: "x",
        resolvedCapNumber: null,
      },
    ];

    expect(getWarnings({ events, presences })).toMatchObject([
      { capNumber: 8, actionCode: "UNKNOWN" },
      { capNumber: 0, actionCode: "UNKNOWN" },
    ]);
  });
});

describe("mergeSubstitutionWarnings", () => {
  const snapshot = createMatchSnapshot();
  const [live] = getWarnings({
    events: [createDraftEvent(IDS.goal, "home", 8, 400)],
    presences: createStartingPresences("home"),
  });
  const draft = createDraft({
    offCameraSubstitutionWarnings: [
      { ...live, eventId: "old", videoTimeSec: 50 },
      {
        ...live,
        eventId: "guest",
        teamSide: "guest",
        reason: "EXCLUDED",
        videoTimeSec: 60,
      },
      { ...live, eventId: "bench", teamSide: "guest", videoTimeSec: 70 },
      {
        ...live,
        eventId: "later",
        periodNumber: 2,
        reason: "DISQUALIFIED",
        videoTimeSec: 700,
      },
    ],
  });

  it("uses the last ones of the engine only where nobody is entered", () => {
    const index = indexPresences(createStartingPresences("home"), snapshot);

    expect(mergeSubstitutionWarnings([live], draft, index)).toMatchObject([
      { eventId: "guest" },
      { eventId: live.eventId },
      { eventId: "later" },
    ]);
  });
});

describe("findCurrentVisualHints", () => {
  const snapshot = createMatchSnapshot();
  const others = createStartingPresences("home", [1, 2]);
  const find = (
    presences: StudioPresence[],
    events: StudioDraftEvent[] = [],
  ) =>
    findCurrentVisualHints(
      [createVisualHint(8, 200), createVisualHint(4, 100)],
      createMatchRecord(snapshot, createDraft({ events })),
      indexPresences(presences, snapshot),
    ).map(({ capNumber }) => capNumber);

  it("are in the order of the video while the players are on the bench", () => {
    expect(find(others)).toEqual([4, 8]);
  });

  it("say nothing until somebody of the team is entered for the period", () => {
    expect(find([])).toEqual([]);
    expect(find(createStartingPresences("guest"))).toEqual([]);
  });

  it("disappear once the player is in the water at that moment", () => {
    expect(find([...others, createPresence("home", 8, 150, 300)])).toEqual([4]);
    expect(find([...others, createPresence("home", 8, 210, 300)])).toEqual([
      4, 8,
    ]);
  });

  it("say nothing about a player who is excluded or disqualified", () => {
    const events = [
      createDraftEvent(IDS.exclusion, "home", 4, 95),
      createDraftEvent(IDS.redCard, "home", 8, 150),
    ];

    expect(find(others, events)).toEqual([]);
  });
});
