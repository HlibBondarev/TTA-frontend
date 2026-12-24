import { describe, expect, it } from "vitest";
import type {
  StudioDraftEvent,
  StudioProject,
  TeamSide,
} from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS as IDS } from "../utils/eventDefinitionIds";
import { setGoalkeeper } from "../utils/lineupUtils";
import { createMatchRecord, indexPresences } from "../utils/rosterStatusUtils";
import {
  createTeamBoard,
  getBoardSides,
  suggestStarters,
} from "../utils/teamBoardUtils";
import { getPeriodBounds } from "../utils/videoTimeUtils";
import {
  createAnalyzedProject,
  createDraft,
  createDraftEvent,
  createPresence,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";

const home = (capNumber: number) => getLineupId("home", capNumber);

const createBoard = (
  project: StudioProject,
  currentSec: number,
  {
    events = [],
    side = "home",
    period = 1,
  }: {
    events?: StudioDraftEvent[];
    side?: TeamSide;
    period?: number;
  } = {},
) => {
  const draft = createDraft({ events });
  const { studioSnapshot: snapshot, stitchState } = project;
  const periods = getPeriodBounds(
    draft.timeAnchors,
    stitchState.segmentMap,
    draft.videoMetadata.durationSec,
  );
  const board = createTeamBoard(
    {
      project,
      draft,
      record: createMatchRecord(snapshot, draft),
      presenceIndex: indexPresences(project.presences, snapshot),
    },
    side,
    periods[period - 1],
    currentSec,
  );
  return { board, suggestion: suggestStarters(project, periods, board) };
};

describe("getBoardSides", () => {
  it.each([
    ["dual_team", null, ["home", "guest"]],
    ["single_team", "guest", ["guest"]],
    ["single_team", null, ["home", "guest"]],
  ] as const)(
    "shows the teams of %s (%s)",
    (mode, singleTeamSide, expected) => {
      expect(getBoardSides({ mode, singleTeamSide })).toEqual(expected);
    },
  );
});

describe("createTeamBoard", () => {
  it("shows who is in the water and who can play", () => {
    const project = createAnalyzedProject({
      presences: createStartingPresences("home"),
    });
    const events = [
      createDraftEvent(IDS.exclusion, "home", 4, 200),
      createDraftEvent(IDS.redCard, "home", 5, 190),
    ];

    const { board } = createBoard(project, 210, { events });

    expect(board).toMatchObject({
      side: "home",
      teamName: "Lions",
      capColor: "white",
      timeSec: 210,
      hasLineup: true,
      activeCount: 5,
      activeLimit: 7,
    });
    expect(
      board.players
        .filter((player) => player.isInWater)
        .map((p) => p.capNumber),
    ).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(board.players[3].status).toEqual({
      kind: "EXCLUDED",
      remainingSec: 8,
    });
    expect(board.players[4].status.kind).toBe("DISQUALIFIED");
  });

  it("marks the goalkeepers and the one who was chosen for the period", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: setGoalkeeper({}, 1, "home", home(9)),
    });

    const { board } = createBoard(project, 100);

    expect(board.players.filter((player) => player.isGoalkeeper)).toMatchObject(
      [{ capNumber: 1 }, { capNumber: 9 }],
    );
  });

  it.each([
    [0, 10],
    [595, 580],
  ])("stays within the period at %d seconds", (currentSec, expected) => {
    const project = createAnalyzedProject({
      presences: createStartingPresences("guest"),
    });

    const { board } = createBoard(project, currentSec, { side: "guest" });

    expect(board).toMatchObject({
      timeSec: expected,
      capColor: "blue",
      activeCount: 7,
    });
  });

  it("shows the start of the period until a lineup is entered", () => {
    const events = [createDraftEvent(IDS.redCard, "home", 5, 190)];

    const { board } = createBoard(createAnalyzedProject(), 300, { events });

    // The player was still allowed to start.
    expect(board).toMatchObject({ hasLineup: false, timeSec: 10 });
    expect(board.players[4].status.kind).toBe("ACTIVE");
  });
});

/** Goalkeepers of the home team in the two periods. */
const withKeepers = (first: number, second: number) =>
  setGoalkeeper(
    setGoalkeeper({}, 1, "home", home(first)),
    2,
    "home",
    home(second),
  );

/** A match in which cap 9 of the home team is a goalkeeper by position, like cap 1. */
const createTwoKeeperSnapshot = () => {
  const snapshot = createAnalyzedProject().studioSnapshot;
  const [keeper] = snapshot.homeLineup;
  const homeLineup = snapshot.homeLineup.map((player) =>
    player.number === 9 ? { ...player, positionId: keeper.positionId } : player,
  );
  return { ...snapshot, homeLineup };
};

describe("suggestStarters", () => {
  it("starts with the goalkeeper of the period", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: withKeepers(1, 9),
    });

    expect(createBoard(project, 0).suggestion).toEqual({
      initialIds: [home(1)],
      previousPeriodNumber: null,
      previousIds: [],
    });
    expect(createBoard(project, 620, { period: 2 }).suggestion).toEqual({
      initialIds: [home(9)],
      previousPeriodNumber: 1,
      previousIds: [],
    });
  });

  it("copies the lineup that ended the previous period", () => {
    const project = createAnalyzedProject({
      presences: [
        ...createStartingPresences("home", [1, 2, 3, 4, 5, 6]),
        createPresence("home", 7, 10, 400),
        createPresence("home", 8, 400, 580),
      ],
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.initialIds).toEqual([]);
    expect(suggestion.previousIds).toEqual([1, 2, 3, 4, 5, 6, 8].map(home));
  });

  it("leaves out players who may not play any more", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: withKeepers(1, 1),
      presences: createStartingPresences("home"),
    });
    const events = [
      createDraftEvent(IDS.redCard, "home", 1, 570),
      createDraftEvent(IDS.redCard, "home", 4, 575),
      // This one only happens in the second period.
      createDraftEvent(IDS.redCard, "home", 5, 800),
    ];

    const { suggestion } = createBoard(project, 620, { period: 2, events });

    expect(suggestion.initialIds).toEqual([]);
    expect(suggestion.previousIds).toEqual([2, 3, 5, 6, 7].map(home));
  });

  it("puts the goalkeeper of the period in place of the last one", () => {
    const project = createAnalyzedProject({
      studioSnapshot: createTwoKeeperSnapshot(),
      goalkeepersByPeriod: withKeepers(1, 9),
      presences: createStartingPresences("home"),
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.previousIds).toEqual([9, 2, 3, 4, 5, 6, 7].map(home));
  });

  it("puts the goalkeeper in place of a field player who was the last one", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: withKeepers(9, 1),
      presences: createStartingPresences("home", [9, 2, 3, 4, 5, 6, 7]),
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.previousIds).toEqual([1, 2, 3, 4, 5, 6, 7].map(home));
  });

  it("keeps a second goalkeeper who played in the field", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: withKeepers(9, 10),
      presences: createStartingPresences("home", [9, 1, 3, 4, 5, 6, 7]),
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.previousIds).toEqual([10, 1, 3, 4, 5, 6, 7].map(home));
  });

  it("replaces the substitute if the chosen goalkeeper had left before", () => {
    const project = createAnalyzedProject({
      studioSnapshot: createTwoKeeperSnapshot(),
      goalkeepersByPeriod: withKeepers(1, 1),
      presences: [
        createPresence("home", 1, 10, 400),
        createPresence("home", 9, 400, 580),
        ...createStartingPresences("home", [2, 3, 4, 5, 6, 7]),
      ],
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.previousIds).toEqual([1, 2, 3, 4, 5, 6, 7].map(home));
  });

  it("does not drop anybody to make room for the goalkeeper", () => {
    const project = createAnalyzedProject({
      goalkeepersByPeriod: withKeepers(1, 1),
      presences: createStartingPresences("home", [2, 3, 4, 5, 6, 7, 8]),
    });

    const { suggestion } = createBoard(project, 620, { period: 2 });

    expect(suggestion.previousIds).toEqual([2, 3, 4, 5, 6, 7, 8].map(home));
  });
});
