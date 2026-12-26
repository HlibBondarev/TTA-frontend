import { describe, expect, it } from "vitest";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioPresence,
  StudioProject,
} from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS as IDS } from "../utils/eventDefinitionIds";
import {
  buildPublishMatchStudioRequest,
  checkMatchFields,
  formatTimeSpan,
  getDefaultMatchFields,
  getPresencesFingerprint,
  parseMatchFields,
  type MatchResult,
} from "../utils/publishRequestUtils";
import type { MatchFields } from "../utils/reviewEditUtils";
import {
  createAnalyzedProject,
  createAnchors,
  createDraft,
  createDraftEvent,
  createGoalPair,
  createPresence,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import {
  createProtocol,
  createSnapshot,
  getLineupId,
} from "./fixtures/studioFixtures";

const { teams } = createSnapshot();
const HOME_ID = teams.home.id;
const GUEST_ID = teams.guest.id;
const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;

const FIELDS: MatchFields = {
  homeScore: "",
  guestScore: "",
  temperature: "",
  reviewVideoUrl: "",
  normalizeTime: true,
};
const NO_RESULT: MatchResult = {
  homeScore: null,
  guestScore: null,
  temperature: null,
  reviewVideoUrl: null,
  normalizeTime: true,
};

const build = (
  draftChanges: Partial<StudioAnalysisDraft> = {},
  projectChanges: Partial<StudioProject> = {},
  result = NO_RESULT,
) => {
  const request = buildPublishMatchStudioRequest(
    {
      project: createAnalyzedProject(projectChanges),
      draft: createDraft(draftChanges),
    },
    result,
  );
  const { teamIds, events, anchors, presences } = request;
  if (!teamIds || !events || !anchors || !presences) {
    throw new Error("The request is incomplete.");
  }
  return { ...request, teamIds, events, anchors, presences };
};

const buildEvent = (changes: Partial<StudioDraftEvent>) =>
  build({ events: [createDraftEvent(IDS.steal, "home", 4, 50, changes)] })
    .events[0];

describe("anchors of the request", () => {
  const getIds = ({ anchors }: ReturnType<typeof build>) =>
    anchors.map(({ id }) => id);
  const getTeamAnchors = (
    { anchors }: ReturnType<typeof build>,
    wantedId: string,
  ) =>
    anchors
      .filter(({ teamId }) => teamId === wantedId)
      .map(({ periodNumber, type, timestamp, videoTimeSec }) => ({
        periodNumber,
        type,
        timestamp,
        videoTimeSec,
      }));

  it("exist once for every team, each with an id of its own", () => {
    const anchors = createAnchors();

    const request = build({ timeAnchors: anchors });

    const ids = getIds(request);
    expect(ids).toHaveLength(anchors.length * 2);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => UUID_PATTERN.test(id ?? ""))).toBe(true);
    const expected = anchors.map(
      ({ periodNumber, type, timestamp, videoTimeSec }) => ({
        periodNumber,
        type,
        timestamp,
        videoTimeSec,
      }),
    );
    expect(getTeamAnchors(request, HOME_ID)).toEqual(expected);
    expect(getTeamAnchors(request, GUEST_ID)).toEqual(expected);
  });

  it("get new ids every time, because the draft has none for a team", () => {
    const draftIds = createAnchors().map(({ id }) => id);

    const ids = [...getIds(build()), ...getIds(build()), ...draftIds];

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("teams of the request", () => {
  const events = [
    ...createGoalPair(5, 100),
    createDraftEvent(IDS.steal, "guest", 3, 40),
  ];
  const presences = [
    ...createStartingPresences("home"),
    ...createStartingPresences("guest", [1, 2]),
  ];

  it("are both teams of a dual-team project", () => {
    const request = build({ events }, { presences });

    expect(request.teamIds).toEqual([HOME_ID, GUEST_ID]);
    expect(request.events).toHaveLength(3);
    expect(request.presences).toHaveLength(9);
  });

  it("are limited to the only team of a single-team project", () => {
    const mode = { mode: "single_team", singleTeamSide: "guest" } as const;

    const request = build({ events, ...mode }, { presences, ...mode });

    expect(request.teamIds).toEqual([GUEST_ID]);
    expect(request.events.map(({ id }) => id)).toEqual([
      events[1].id,
      events[2].id,
    ]);
    expect(request.presences.map((item) => item.matchLineupId)).toEqual([
      getLineupId("guest", 1),
      getLineupId("guest", 2),
    ]);
    expect(request.anchors).toHaveLength(createAnchors().length);
    expect(new Set(request.anchors.map(({ teamId }) => teamId))).toEqual(
      new Set([GUEST_ID]),
    );
  });

  it("do not publish players who are in no lineup", () => {
    const stranger = {
      ...createPresence("home", 1, 10, 20),
      matchLineupId: "stranger",
    };

    expect(build({}, { presences: [stranger] }).presences).toEqual([]);
  });
});

describe("events of the request", () => {
  it("contain exactly what TTA stores", () => {
    const event = buildEvent({
      isLeadToGoal: true,
      locationX: 33.33333,
      locationY: 66.666,
      shotLocationX: 12.345678,
      shotLocationY: 101,
      normalizedMatchTimeSec: 425,
      isNormalizedTimeLocked: true,
    });

    expect(event).toEqual({
      id: "Steal-home-4-50",
      matchLineupId: getLineupId("home", 4),
      eventDefinitionId: IDS.steal,
      periodNumber: 1,
      eventTimestamp: "2026-12-05T10:00:50Z",
      isLeadToGoal: true,
      locationX: 33.33,
      locationY: 66.67,
      shotLocationX: 12.35,
      shotLocationY: 100,
      videoTimeSec: 50,
      normalizedMatchTime: "00:07:05",
      isNormalizedTimeLocked: true,
    });
  });

  it("have no clean time and no video time unless they are known", () => {
    expect(buildEvent({ videoTimeSec: null })).toMatchObject({
      videoTimeSec: null,
      normalizedMatchTime: null,
      isNormalizedTimeLocked: false,
    });
  });

  it("are only locked together with a clean time", () => {
    expect(buildEvent({ isNormalizedTimeLocked: true })).toMatchObject({
      normalizedMatchTime: null,
      isNormalizedTimeLocked: false,
    });
    expect(
      buildEvent({ isNormalizedTimeLocked: true, normalizedMatchTimeSec: 86_400 }),
    ).toMatchObject({ normalizedMatchTime: null, isNormalizedTimeLocked: false });
  });

  it("never say that a goal led to a goal", () => {
    const [goal, conceded] = createGoalPair(5, 100, { isLeadToGoal: true });

    const { events } = build({ events: [goal, conceded] });

    expect(events.map(({ isLeadToGoal }) => isLeadToGoal)).toEqual([
      false,
      false,
    ]);
  });

  it.each([
    [0, "00:00:00"],
    [59.999, "00:00:59"],
    [425, "00:07:05"],
    [3723, "01:02:03"],
    [86_399, "23:59:59"],
  ])("write %s seconds as %s", (timeSec, expected) => {
    expect(formatTimeSpan(timeSec)).toBe(expected);
  });
});

describe("players in the water of the request", () => {
  it("get their timestamps from the video of the draft", () => {
    const presence = {
      ...createPresence("home", 4, 10, 200.25),
      timeIn: "2020-01-01T00:00:00Z",
      timeOut: "2020-01-01T00:01:00Z",
    };

    expect(build({}, { presences: [presence] }).presences).toEqual([
      {
        id: "presence-home-4-10",
        matchLineupId: getLineupId("home", 4),
        periodNumber: 1,
        timeIn: "2026-12-05T10:00:10Z",
        timeOut: "2026-12-05T10:03:20.250000Z",
        timeInVideoSec: 10,
        timeOutVideoSec: 200.25,
      },
    ]);
  });
});

describe("fingerprint of the players in the water", () => {
  const presences = [
    createPresence("home", 1, 10, 580),
    createPresence("guest", 2, 10, 200),
  ];
  const getFingerprint = (changes: Partial<StudioProject> = {}) =>
    getPresencesFingerprint(createAnalyzedProject({ presences, ...changes }));

  it("does not depend on their order or on what the engine derives", () => {
    const [first, second] = presences;

    expect(
      getFingerprint({ presences: [second, { ...first, confidence: 0.5 }] }),
    ).toBe(getFingerprint());
  });

  it.each<[string, Partial<StudioPresence>]>([
    ["id", { id: "another" }],
    ["player", { matchLineupId: getLineupId("home", 3) }],
    ["period", { periodNumber: 2 }],
    ["start", { timeInVideoSec: 11 }],
    ["end", { timeOutVideoSec: 579 }],
  ])("changes with the %s", (_name, changes) => {
    const [first, second] = presences;

    expect(
      getFingerprint({ presences: [{ ...first, ...changes }, second] }),
    ).not.toBe(getFingerprint());
  });

  it("ignores players of a team that is not published", () => {
    const [first] = presences;
    const mode = { mode: "single_team", singleTeamSide: "home" } as const;

    expect(getFingerprint(mode)).toBe(
      getFingerprint({ ...mode, presences: [first] }),
    );
  });
});

describe("fields of the match", () => {
  const snapshot = createSnapshot();
  const withMatch = (changes: Partial<typeof snapshot.match>) => ({
    ...snapshot,
    match: { ...snapshot.match, ...changes },
  });

  it("start with the final score of the protocol by cap color", () => {
    const project = createAnalyzedProject({
      protocol: createProtocol(),
      studioSnapshot: withMatch({ homeScore: 9, guestScore: 8 }),
    });
    const swapped = createDraft({
      capColors: {
        homeCapColor: "blue",
        guestCapColor: "white",
        source: "protocol",
      },
    });

    expect(getDefaultMatchFields(project, createDraft())).toMatchObject({
      homeScore: "2",
      guestScore: "1",
    });
    expect(getDefaultMatchFields(project, swapped)).toMatchObject({
      homeScore: "1",
      guestScore: "2",
    });
  });

  it("start with the values of the match if a total is not readable", () => {
    const protocol = createProtocol();
    const { white, blue } = protocol.scoreSummary;
    const project = createAnalyzedProject({
      protocol: {
        ...protocol,
        scoreSummary: { white, blue: { ...blue, totalGoals: null } },
      },
      studioSnapshot: withMatch({
        homeScore: 9,
        guestScore: 8,
        temperature: 26.5,
        reviewVideoUrl: "https://example.com/video",
      }),
    });

    expect(getDefaultMatchFields(project, createDraft())).toEqual({
      homeScore: "9",
      guestScore: "8",
      temperature: "26.5",
      reviewVideoUrl: "https://example.com/video",
      normalizeTime: true,
    });
  });

  it("start empty if nothing is known", () => {
    expect(
      getDefaultMatchFields(createAnalyzedProject(), createDraft()),
    ).toEqual(FIELDS);
  });

  it("are sent as numbers and without blanks", () => {
    const result = parseMatchFields({
      homeScore: "12",
      guestScore: "0",
      temperature: " -3.5 ",
      reviewVideoUrl: "  https://example.com/video ",
      normalizeTime: false,
    });

    expect(build({}, {}, result)).toMatchObject({
      homeScore: 12,
      guestScore: 0,
      temperature: -3.5,
      reviewVideoUrl: "https://example.com/video",
      normalizeTime: false,
    });
  });

  it("are null if they are empty, so TTA keeps its values", () => {
    expect(parseMatchFields({ ...FIELDS, reviewVideoUrl: "   " })).toEqual(
      NO_RESULT,
    );
  });

  it.each<[string, Partial<MatchFields>]>([
    ["nothing", {}],
    ["both scores", { homeScore: "0", guestScore: "11" }],
    ["the lowest temperature", { temperature: "-50" }],
    ["the highest temperature", { temperature: "60" }],
    ["the longest URL", { reviewVideoUrl: ` ${"x".repeat(2048)} ` }],
  ])("may contain %s", (_name, changes) => {
    expect(checkMatchFields({ ...FIELDS, ...changes })).toEqual([]);
  });

  it.each<[string, Partial<MatchFields>, RegExp]>([
    ["only one score", { homeScore: "3" }, /both teams or of neither/],
    ["a negative score", { homeScore: "-1", guestScore: "2" }, /whole numbers/],
    ["a broken score", { homeScore: "1.5", guestScore: "2" }, /whole numbers/],
    [
      "a score that no integer can hold",
      { homeScore: "2147483648", guestScore: "2" },
      /whole numbers/,
    ],
    ["a word as temperature", { temperature: "warm" }, /from -50 to 60/],
    ["too much heat", { temperature: "60.5" }, /from -50 to 60/],
    ["too much frost", { temperature: "-51" }, /from -50 to 60/],
    ["a long URL", { reviewVideoUrl: "x".repeat(2049) }, /at most 2048/],
  ])("may not contain %s", (_name, changes, message) => {
    expect(checkMatchFields({ ...FIELDS, ...changes })).toEqual([
      expect.stringMatching(message),
    ]);
  });
});
