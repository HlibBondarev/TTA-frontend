import { describe, expect, it } from "vitest";
import type {
  StudioDraftEvent,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  findTeamRepresentative,
  findTopCandidate,
  getActivePlayers,
  getEventPlayers,
  getQuickPicks,
} from "../utils/attributionUtils";
import { WATER_POLO_EVENT_IDS as IDS } from "../utils/eventDefinitionIds";
import { setGoalkeeper } from "../utils/lineupUtils";
import {
  createMatchRecord,
  createVideoMoment,
  indexPresences,
} from "../utils/rosterStatusUtils";
import { getRosterAt, type RosterSource } from "../utils/teamBoardUtils";
import {
  createAnalyzedProject,
  createDraft,
  createDraftEvent,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";

const home = (capNumber: number) => getLineupId("home", capNumber);
const getCaps = (players: readonly { capNumber: number }[]) =>
  players.map(({ capNumber }) => capNumber);

/** Caps 1 to 7 of the home team start; cap 3 is excluded and cap 4 disqualified before 100 s. */
const createSource = (
  project: StudioProject = createAnalyzedProject({
    presences: createStartingPresences("home"),
  }),
): RosterSource => {
  const draft = createDraft({
    events: [
      createDraftEvent(IDS.redCard, "home", 4, 50),
      createDraftEvent(IDS.exclusion, "home", 3, 95),
    ],
  });
  const { studioSnapshot: snapshot, presences } = project;
  return {
    project,
    draft,
    record: createMatchRecord(snapshot, draft),
    presenceIndex: indexPresences(presences, snapshot),
  };
};

const createEvent = (
  capNumber: number | null,
  changes: Partial<StudioDraftEvent> = {},
): StudioDraftEvent =>
  createDraftEvent(IDS.steal, "home", capNumber, 99, changes);

const createCandidate = (capNumber: number, score: number) => ({
  matchLineupId: home(capNumber),
  capNumber,
  score,
  reason: "OCR_WEAK",
});

describe("players of an event", () => {
  it("are the whole team with its state at that moment", () => {
    const players = getEventPlayers(createSource(), createEvent(null));

    expect(players.map(({ status }) => status.kind)).toEqual([
      "ACTIVE",
      "ACTIVE",
      "EXCLUDED",
      "DISQUALIFIED",
      "ACTIVE",
      "ACTIVE",
      "ACTIVE",
      "ON_BENCH",
      "ON_BENCH",
      "ON_BENCH",
    ]);
    expect(getCaps(getActivePlayers(players))).toEqual([1, 2, 5, 6, 7]);
  });

  it("offer the candidates first and then everybody in the water", () => {
    const event = createEvent(null, {
      candidateLineupIds: [createCandidate(6, 0.4), createCandidate(9, 0.7)],
    });

    const picks = getQuickPicks(getEventPlayers(createSource(), event), event);

    expect(getCaps(picks)).toEqual([9, 6, 1, 2, 5, 7]);
    expect(picks[0].candidate).toMatchObject({ score: 0.7 });
    expect(picks[2].candidate).toBeNull();
  });

  it("always offer the player who is named already", () => {
    const event = createEvent(10);

    const picks = getQuickPicks(getEventPlayers(createSource(), event), event);

    expect(getCaps(picks)).toEqual([1, 2, 5, 6, 7, 10]);
  });
});

describe("player who stands for a team", () => {
  const find = (project: StudioProject, videoTimeSec = 99) => {
    const source = createSource(project);
    const roster = getRosterAt(source, "home", createVideoMoment(1, videoTimeSec));
    return findTeamRepresentative(project, "home", 1, roster)?.capNumber;
  };
  const withPlayers = (
    capNumbers: readonly number[],
    changes: Partial<StudioProject> = {},
  ) =>
    createAnalyzedProject({
      presences: createStartingPresences("home", capNumbers),
      ...changes,
    });

  it("is the goalkeeper chosen for the period", () => {
    const goalkeepersByPeriod = setGoalkeeper({}, 1, "home", home(2));

    expect(find(withPlayers([1, 2, 5], { goalkeepersByPeriod }))).toBe(2);
  });

  it("is any goalkeeper in the water otherwise", () => {
    const goalkeepersByPeriod = setGoalkeeper({}, 1, "home", home(8));

    expect(find(withPlayers([1, 2, 5], { goalkeepersByPeriod }))).toBe(1);
  });

  it("is the captain, or else the lowest cap, without a goalkeeper", () => {
    expect(find(withPlayers([2, 5, 6], { homeCaptainLineupId: home(6) }))).toBe(
      6,
    );
    expect(find(withPlayers([5, 2, 6], { homeCaptainLineupId: home(9) }))).toBe(
      2,
    );
  });

  it("is the captain of the same team", () => {
    const project = createAnalyzedProject({
      presences: createStartingPresences("guest", [2, 5]),
      guestCaptainLineupId: getLineupId("guest", 5),
      homeCaptainLineupId: getLineupId("guest", 2),
    });
    const source = createSource(project);
    const roster = getRosterAt(source, "guest", createVideoMoment(1, 99));

    expect(findTeamRepresentative(project, "guest", 1, roster)?.capNumber).toBe(
      5,
    );
  });

  it("comes from the bench if nobody is known to be in the water", () => {
    expect(find(withPlayers([3, 4]))).toBe(1);
  });
});

describe("findTopCandidate", () => {
  const source = createSource();
  const find = (event: StudioDraftEvent) =>
    findTopCandidate(getEventPlayers(source, event), event)?.capNumber;

  it("is the best candidate of the analysis", () => {
    const candidateLineupIds = [createCandidate(5, 0.4), createCandidate(6, 0.7)];

    expect(find(createEvent(null, { candidateLineupIds }))).toBe(6);
  });

  it("does not exist if the analysis names nobody", () => {
    expect(find(createEvent(null))).toBeUndefined();
  });

  it("is only offered for a team event without a player", () => {
    const changes = {
      isTeamEvent: true,
      candidateLineupIds: [createCandidate(6, 0.7)],
    };

    expect(find(createEvent(1, changes))).toBeUndefined();
    expect(find(createEvent(null, changes))).toBe(6);
  });
});
