import { describe, expect, it } from "vitest";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioDraftTimeAnchor,
  StudioProject,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import {
  hasActivePlay,
  validatePublishReadiness,
  type PublishContext,
} from "../utils/publishReadinessUtils";
import {
  createAnalyzedProject,
  createAnchor,
  createDefinitions,
  createDraft,
  createDraftEvent,
  createGoalPair,
  createMatchSnapshot,
  createMatchVideo,
  createPresence,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import { createAnalysisState, getLineupId } from "./fixtures/studioFixtures";
import { WATER_POLO_EVENT_IDS as IDS } from "./fixtures/waterPoloCatalog";

const NOW_MS = Date.parse("2026-12-06T12:00:00Z");
/** The home team wins 1:0, and everything about the match is known. */
const PAIR = createGoalPair(5, 100);
const CONTEXT: PublishContext = {
  matchFields: {
    homeScore: "1",
    guestScore: "0",
    temperature: "",
    reviewVideoUrl: "",
    normalizeTime: true,
  },
  nowMs: NOW_MS,
  isActionPending: false,
  isDraftLoading: false,
  draftError: null,
  isProjectDirty: false,
  substitutionWarningCount: 0,
};

interface Changes {
  draft?: Partial<StudioAnalysisDraft>;
  project?: Partial<StudioProject>;
  context?: Partial<PublishContext>;
}

const validate = ({ draft, project, context }: Changes = {}) =>
  validatePublishReadiness(
    {
      project: createAnalyzedProject({
        presences: createStartingPresences("home"),
        ...project,
      }),
      draft: createDraft({ events: PAIR, ...draft }),
    },
    { ...CONTEXT, ...context },
  );

const withFields = (
  changes: Partial<PublishContext["matchFields"]>,
): Changes => ({
  context: { matchFields: { ...CONTEXT.matchFields, ...changes } },
});

const createSteal = (capNumber: number | null, videoTimeSec: number) =>
  createDraftEvent(IDS.steal, "home", capNumber, videoTimeSec);

describe("active play of a period", () => {
  it.each<[string, boolean, StudioDraftTimeAnchor[]]>([
    [
      "lies between the start and the end",
      true,
      [createAnchor("PeriodStart", 1, 10), createAnchor("PeriodEnd", 1, 20)],
    ],
    [
      "needs an end",
      false,
      [createAnchor("PeriodStart", 1, 10), createAnchor("PeriodEnd", 2, 20)],
    ],
    [
      "needs some time",
      false,
      [createAnchor("PeriodStart", 1, 10), createAnchor("PeriodEnd", 1, 10)],
    ],
    [
      "is not known in the wrong order",
      false,
      [createAnchor("PeriodEnd", 1, 10), createAnchor("PeriodStart", 1, 20)],
    ],
    [
      "may start after a stoppage",
      true,
      [
        createAnchor("PeriodStart", 1, 10),
        createAnchor("StoppageStart", 1, 10),
        createAnchor("StoppageEnd", 1, 20),
        createAnchor("PeriodEnd", 1, 30),
      ],
    ],
    [
      "is not reduced by a stoppage that starts with the period, as in the database",
      true,
      [
        createAnchor("PeriodStart", 1, 10),
        createAnchor("StoppageStart", 1, 10),
        createAnchor("StoppageEnd", 1, 30),
        createAnchor("PeriodEnd", 1, 30),
      ],
    ],
    [
      "counts from the last of two starts",
      true,
      [
        createAnchor("PeriodStart", 1, 10),
        createAnchor("StoppageEnd", 1, 20),
        createAnchor("PeriodEnd", 1, 30),
      ],
    ],
  ])("%s", (_rule, expected, anchors) => {
    expect(hasActivePlay(anchors.toReversed(), 1)).toBe(expected);
  });
});

describe("a match that is ready", () => {
  it("has neither blockers nor warnings", () => {
    expect(validate()).toEqual({ blockers: [], warnings: [] });
  });

  it("may contain what the recording does not show", () => {
    const [goal, conceded] = PAIR;
    const events = [{ ...goal, videoTimeSec: null }, conceded];

    expect(validate({ draft: { events } }).blockers).toEqual([]);
  });
});

describe("blockers", () => {
  it.each<[string, string, Changes]>([
    [
      "a request that runs",
      "The project is being processed. Wait until that has finished.",
      { context: { isActionPending: true } },
    ],
    [
      "a running stitch",
      "The project is being processed. Wait until that has finished.",
      { project: { stitchState: { ...createMatchVideo(), status: "queued" } } },
    ],
    [
      "a running analysis",
      "The project is being processed. Wait until that has finished.",
      {
        project: {
          analysisState: createAnalysisState({
            status: "processing",
            hasDraft: true,
          }),
        },
      },
    ],
    [
      "a new draft that is being loaded",
      "A new draft is being loaded. Wait until it is shown.",
      { context: { isDraftLoading: true, draftError: "An earlier failure." } },
    ],
    [
      "a new draft that could not be loaded",
      "The latest draft could not be loaded, so the events may be outdated: The engine is busy. Retry that at the top of this step.",
      { context: { draftError: "The engine is busy." } },
    ],
    [
      "a team that was not analyzed",
      "The draft was made without Sharks. Analyze the match again.",
      { draft: { mode: "single_team", singleTeamSide: "home" } },
    ],
    [
      "a stay in the water without duration",
      "1 stay in the water without any duration. Correct the substitutions in Step 3.",
      { project: { presences: [createPresence("home", 4, 50, 50)] } },
    ],
    [
      "one score",
      "Enter the scores of both teams or of neither.",
      withFields({ guestScore: "" }),
    ],
    [
      "a temperature that cannot be",
      "Enter a temperature from -50 to 60 °C.",
      withFields({ temperature: "99" }),
    ],
    [
      "a video URL that is too long",
      "Shorten the video URL to at most 2048 characters.",
      withFields({ reviewVideoUrl: "x".repeat(2049) }),
    ],
  ])("include %s", (_name, message, changes) => {
    expect(validate(changes).blockers).toEqual([{ message }]);
  });

  it("name the first event without a player", () => {
    const events = [...PAIR, createSteal(null, 90), createSteal(null, 40)];

    expect(validate({ draft: { events } }).blockers).toEqual([
      {
        message:
          "2 events without a player. Choose the player or delete the event.",
        eventId: "Steal-home-null-40",
      },
    ]);
  });

  it.each([
    [
      "a player of the other team",
      { matchLineupId: getLineupId("guest", 4) },
      /^1 event with a player who is not in the lineup/,
    ],
    [
      "a protocol time that is missing",
      { isNormalizedTimeLocked: true },
      /^1 event with a protocol time that cannot be stored/,
    ],
    [
      "a protocol time of a whole day",
      { isNormalizedTimeLocked: true, normalizedMatchTimeSec: 86_400 },
      /^1 event with a protocol time that cannot be stored/,
    ],
  ])("name an event with %s", (_name, changes, message) => {
    const steal = { ...createSteal(4, 50), ...changes };

    expect(validate({ draft: { events: [...PAIR, steal] } }).blockers).toEqual([
      { message: expect.stringMatching(message), eventId: steal.id },
    ]);
  });

  it("name a goal that is marked as Lead→Goal", () => {
    const [goal, conceded] = PAIR;
    const events = [{ ...goal, isLeadToGoal: true }, conceded];

    expect(validate({ draft: { events } }).blockers).toEqual([
      {
        message: expect.stringContaining("marked as Lead→Goal"),
        eventId: goal.id,
      },
    ]);
  });

  it("ignore the events of a team that is not published", () => {
    const mode = { mode: "single_team", singleTeamSide: "guest" } as const;
    const events = [...PAIR, createSteal(null, 40)];

    expect(validate({ draft: { events, ...mode }, project: mode })).toEqual({
      blockers: [],
      warnings: [],
    });
  });

  it("accept times up to five minutes ahead of the clock", () => {
    const lastMs = Date.parse("2026-12-05T10:19:50Z");
    const toleranceMs = 5 * 60_000;
    const check = (nowMs: number) => validate({ context: { nowMs } }).blockers;

    expect(check(lastMs - toleranceMs)).toEqual([]);
    expect(check(lastMs - toleranceMs - 1)).toEqual([
      { message: expect.stringContaining("lie in the future") },
    ]);
  });

  it("find a player in the water in the future", () => {
    const presences = [createPresence("home", 4, 10, 9000)];
    const nowMs = Date.parse("2026-12-05T10:30:00Z");

    expect(
      validate({ project: { presences }, context: { nowMs } }).blockers,
    ).toEqual([{ message: expect.stringContaining("lie in the future") }]);
  });
});

describe("clean time", () => {
  const timeAnchors = [createAnchor("PeriodStart", 1, 10)];

  it("needs play in every period with events that have none", () => {
    const events = [...PAIR, createSteal(4, 700)];

    expect(validate({ draft: { events, timeAnchors } }).blockers).toEqual([
      { message: expect.stringMatching(/^The time anchors show no play in P1, P2\./) },
    ]);
  });

  it("is not needed for events with a protocol time", () => {
    const locked = PAIR.map((event) => ({
      ...event,
      isNormalizedTimeLocked: true,
      normalizedMatchTimeSec: 90,
    }));

    expect(validate({ draft: { events: locked, timeAnchors } }).blockers).toEqual(
      [],
    );
  });

  it("is not needed if it is not normalized", () => {
    expect(
      validate({ draft: { timeAnchors }, ...withFields({ normalizeTime: false }) })
        .blockers,
    ).toEqual([]);
  });

  it("may be wrong if the period has no start", () => {
    const anchors = [
      createAnchor("StoppageEnd", 1, 20),
      createAnchor("PeriodEnd", 1, 580),
    ];

    expect(validate({ draft: { timeAnchors: anchors } })).toEqual({
      blockers: [],
      warnings: [
        {
          message:
            "The start or the end of P1 has no time anchor, so the clean time of its events may be wrong.",
        },
      ],
    });
  });
});

describe("warnings", () => {
  it.each<[string, string, Changes]>([
    [
      "missed substitutions",
      "2 missed substitutions: the protocol names a player who was not in the water. Check Step 3.",
      { context: { substitutionWarningCount: 2 } },
    ],
    [
      "roster fouls without a row",
      "1 roster foul of the protocol without a row on its timeline. Check that the list has them.",
      {
        draft: {
          unplacedRosterHints: [
            {
              teamSide: "home",
              capColor: "white",
              capNumber: 4,
              matchLineupId: getLineupId("home", 4),
              kind: "exclusion",
              count: 1,
              reason: "Not in the timeline.",
            },
          ],
        },
      },
    ],
    [
      "a score that the goals contradict",
      "The final score of Lions is 3, but the events in the list add up to 1.",
      withFields({ homeScore: "3" }),
    ],
  ])("include %s", (_name, message, changes) => {
    expect(validate(changes)).toEqual({ blockers: [], warnings: [{ message }] });
  });

  it("offer to save the project", () => {
    expect(validate({ context: { isProjectDirty: true } }).warnings).toEqual([
      {
        message: expect.stringContaining("are not saved in the engine"),
        isSolvedBySaving: true,
      },
    ]);
  });

  it("tell that the video and the draft are out of date", () => {
    const { warnings } = validate({
      project: {
        stitchState: { ...createMatchVideo(), isStale: true },
        analysisState: createAnalysisState({
          status: "completed",
          hasDraft: true,
          isStale: true,
        }),
      },
    });

    expect(warnings).toHaveLength(2);
  });

  it("name events that nobody has reviewed, unless they are blocked anyway", () => {
    const events = [
      ...PAIR,
      { ...createSteal(null, 30), needsReview: true },
      { ...createSteal(4, 50), needsReview: true },
    ];

    expect(validate({ draft: { events } }).warnings).toEqual([
      {
        message: "1 event that nobody has reviewed yet.",
        eventId: "Steal-home-4-50",
      },
    ]);
  });

  it("name what led to a goal that was deleted", () => {
    const steal = {
      ...createSteal(4, 90),
      isLeadToGoal: true,
      leadsToEventId: PAIR[0].id,
    };
    expect(
      validate({ draft: { events: [...PAIR, steal] } }).warnings,
    ).toEqual([]);

    const { warnings } = validate({
      draft: { events: [steal, PAIR[1]] },
      ...withFields({ homeScore: "0" }),
    });

    expect(warnings).toEqual([
      {
        message: expect.stringContaining("whose goal is no longer in the list"),
        eventId: steal.id,
      },
    ]);
  });

  it("tell that a team would lose all of its events", () => {
    expect(validate({ draft: { events: [PAIR[0]] } }).warnings).toEqual([
      {
        message:
          "There are no events of Sharks. Everything that TTA has of the team will be deleted.",
      },
    ]);
  });

  it("count an own goal for the other team", () => {
    const events = [...PAIR, createDraftEvent(IDS.ownGoal, "home", 3, 200)];

    expect(
      validate({ draft: { events }, ...withFields({ guestScore: "1" }) }),
    ).toEqual({ blockers: [], warnings: [] });
  });

  describe("compare the final score with the list of", () => {
    const MODERN = createMatchSnapshot();
    /** Taken before the database knew own goals. */
    const LEGACY = createMatchSnapshot({
      eventDefinitions: createDefinitions().map((definition) => ({
        ...definition,
        isOwnGoal: undefined,
      })),
    });
    const OWN_GOAL = createDraftEvent(IDS.ownGoal, "guest", 3, 200);
    const getMessages = (
      studioSnapshot: StudioSnapshot,
      homeScore: string,
      events: StudioDraftEvent[],
    ) => {
      const { blockers, warnings } = validate({
        draft: { events },
        project: { studioSnapshot },
        ...withFields({ homeScore }),
      });
      return [...blockers, ...warnings].map(({ message }) => message);
    };

    it("an older snapshot, and say that own goals may be missing", () => {
      expect(getMessages(LEGACY, "2", [...PAIR, OWN_GOAL])).toEqual([
        "The final score of Lions is 2, but the events in the list add up to 1. This older snapshot has no own-goal flag, so own goals of the other team are not counted.",
      ]);
    });

    it("a snapshot that knows own goals, and only name the difference", () => {
      expect(getMessages(MODERN, "2", [...PAIR])).toEqual([
        "The final score of Lions is 2, but the events in the list add up to 1.",
      ]);
      expect(getMessages(MODERN, "2", [...PAIR, OWN_GOAL])).toEqual([]);
    });

    it("an older snapshot with too many goals, which no own goal explains", () => {
      expect(getMessages(LEGACY, "0", [...PAIR, OWN_GOAL])).toEqual([
        "The final score of Lions is 0, but the events in the list add up to 1.",
      ]);
    });

    it("an older snapshot in which the opponent has no goal that may be one", () => {
      const events = [
        PAIR[0],
        createDraftEvent(IDS.ownGoal, "home", 3, 200),
        createDraftEvent(IDS.exclusion, "guest", 4, 210),
      ];

      expect(getMessages(LEGACY, "2", events)).toEqual([
        "The final score of Lions is 2, but the events in the list add up to 1.",
      ]);
    });
  });
});
