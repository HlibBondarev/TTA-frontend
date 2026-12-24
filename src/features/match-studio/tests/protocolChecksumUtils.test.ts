import { describe, expect, it } from "vitest";
import type {
  ProtocolChecksumName,
  ProtocolEventCells,
  ProtocolIssueCode,
  ProtocolParseResponse,
  ProtocolValidationIssue,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import {
  confirmCapColors,
  revalidateProtocol,
  swapCapColors,
} from "../utils/protocolChecksumUtils";
import engineAnswer from "./fixtures/engineProtocolAnswer.json";
import {
  createProtocol,
  createSnapshot,
  getLineupId,
  getRow,
  PROTOCOL_ROWS,
} from "./fixtures/studioFixtures";

type RowChanges = Record<number, Partial<ProtocolEventCells>>;

const changeRows = (changes: RowChanges): ProtocolEventCells[] =>
  PROTOCOL_ROWS.map((row, index) => ({ ...row, ...changes[index] }));

/** Re-validates the flawless protocol after a change of its rows, its tables or the match. */
const revalidate = (
  rows: readonly ProtocolEventCells[],
  changeTables?: (protocol: ProtocolParseResponse) => void,
  snapshot: StudioSnapshot = createSnapshot(),
): ProtocolParseResponse => {
  const protocol = structuredClone(createProtocol());
  changeTables?.(protocol);
  return revalidateProtocol(protocol, rows, snapshot);
};

const withFoulLimit = (maxPersonalFouls: number | null): StudioSnapshot => {
  const { sportConfiguration } = createSnapshot();
  return createSnapshot({
    sportConfiguration: { ...sportConfiguration, maxPersonalFouls },
  });
};

/** `severity checksum [rows] message`, which is all a user sees of an issue. */
const describeIssue = ({
  severity,
  checksum,
  rowIndexes,
  message,
}: ProtocolValidationIssue): string =>
  `${severity} ${checksum ?? "structure"} [${rowIndexes.join()}] ${message}`;

const describeIssues = (protocol: ProtocolParseResponse): string[] =>
  protocol.validation.issues.map((issue) => describeIssue(issue));

const getPassedChecksums = (
  protocol: ProtocolParseResponse,
): ProtocolChecksumName[] =>
  protocol.validation.checksums
    .filter(({ passed }) => passed)
    .map(({ name }) => name);

describe("revalidateProtocol", () => {
  it("gives the same answer as the engine for a sheet with many problems", () => {
    // Written by `validate_protocol` of the engine for a synthetic sheet.
    const answer = engineAnswer as ProtocolParseResponse;

    const result = revalidateProtocol(
      { ...answer, unplacedRosterHints: [] },
      answer.events,
      createSnapshot(),
    );

    expect(result).toEqual(answer);
  });

  it("accepts a flawless protocol", () => {
    const protocol = revalidate(PROTOCOL_ROWS);

    expect(describeIssues(protocol)).toEqual([]);
    expect(protocol.validation).toMatchObject({
      isValid: true,
      errorCount: 0,
      warningCount: 0,
    });
    expect(getPassedChecksums(protocol)).toEqual([
      "clock_monotonic",
      "running_score_continuity",
      "player_goal_tallies",
      "player_foul_counts",
    ]);
    expect(protocol.unplacedRosterHints).toEqual([]);
  });

  it("derives everything from the cells of a player row", () => {
    expect(getRow(revalidate(PROTOCOL_ROWS), 6)).toEqual({
      rowIndex: 6,
      periodNumber: 2,
      clock: "2:20",
      clockSeconds: 140,
      normalizedMatchTimeSec: 340,
      actionCode: "ВЗ",
      suggestedActionCode: null,
      mappedEventDefinitionId: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f80",
      isTeamEvent: false,
      isDisqualification: true,
      capNumber: 3,
      capColor: "blue",
      teamSide: "guest",
      matchLineupId: getLineupId("guest", 3),
      runningScore: null,
      whiteScore: null,
      blueScore: null,
      issueCodes: [],
      needsReview: false,
    });
  });

  it("never links a team event to a player", () => {
    const rows = changeRows({ 4: { capNumber: 2 } });

    expect(getRow(revalidate(rows), 4)).toMatchObject({
      actionCode: "ТА",
      isTeamEvent: true,
      capNumber: null,
      matchLineupId: null,
      teamSide: "guest",
    });
  });

  it("numbers the rows by their position and marks the ones with issues", () => {
    const protocol = revalidate([
      { ...PROTOCOL_ROWS[0], runningScore: null },
      ...PROTOCOL_ROWS,
    ]);

    expect(protocol.events.map(({ rowIndex }) => rowIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(getRow(protocol, 0)).toMatchObject({
      needsReview: true,
      issueCodes: ["MISSING_RUNNING_SCORE", "PLAYER_GOAL_TALLY_MISMATCH"],
    });
    expect(getRow(protocol, 2)).toMatchObject({
      needsReview: false,
      issueCodes: [],
    });
  });

  it("counts errors and warnings per checksum", () => {
    const protocol = revalidate(
      changeRows({ 5: { runningScore: "1;1" } }),
      ({ scoreSummary }) => {
        scoreSummary.white.totalGoals = 9;
      },
    );

    expect(protocol.validation).toMatchObject({
      isValid: false,
      errorCount: 1,
      warningCount: 1,
    });
    expect(protocol.validation.checksums[1]).toEqual({
      name: "running_score_continuity",
      passed: false,
      errorCount: 1,
      warningCount: 1,
    });
  });
});

describe("protocol issues caused by a row", () => {
  it.each<[ProtocolIssueCode, RowChanges, string]>([
    [
      "CLOCK_PARSE_ERROR",
      { 1: { clock: "5;42" } },
      "error clock_monotonic [1] Row 1: clock '5;42' is not a readable M:SS time.",
    ],
    [
      "CLOCK_OUT_OF_RANGE",
      { 0: { clock: "9:10" } },
      "error clock_monotonic [0] Row 0: clock 9:10 is outside 0:00-8:00.",
    ],
    [
      "CLOCK_NON_MONOTONIC",
      { 1: { clock: "7:30" } },
      "error clock_monotonic [1] Row 1: clock 7:30 breaks the countdown of period 1 (previous 7:10, next 3:15).",
    ],
    [
      "PERIOD_SEQUENCE_INVALID",
      { 5: { periodNumber: 1, clock: "3:00" } },
      "error clock_monotonic [5] Row 5: period 1 follows period 2.",
    ],
    [
      "RUNNING_SCORE_MISMATCH",
      { 3: { runningScore: "2-1" } },
      "error running_score_continuity [3] Row 3: running score 2-1 does not continue the timeline (expected 1-1).",
    ],
    [
      "MISSING_RUNNING_SCORE",
      { 3: { runningScore: null } },
      "error running_score_continuity [3] Row 3: goal without a running score.",
    ],
    [
      "UNKNOWN_ACTION_CODE",
      { 5: { actionCode: "UNKNOWN" } },
      "error structure [5] Row 5: the action code is blank or unreadable.",
    ],
    [
      "CAP_COLOR_MISSING",
      { 5: { capColor: null } },
      "error structure [5] Row 5: the cap color is blank or unreadable, so the team is unknown.",
    ],
    [
      "CAP_NOT_IN_LINEUP",
      { 5: { capNumber: 9 } },
      "error structure [5] Row 5: the cap does not match exactly one entry of the home lineup.",
    ],
    [
      "PENALTY_WITHOUT_OUTCOME",
      { 3: { clock: "3:14" } },
      "warning structure [2] Row 2: the penalty has no Г or НР row of the other team at the same clock.",
    ],
    [
      "ORPHAN_UNREALIZED_PENALTY",
      { 5: { actionCode: "НР" } },
      "warning structure [5] Row 5: НР does not follow a П row of the other team at the same clock.",
    ],
  ])("reports %s", (code, changes, expected) => {
    const protocol = revalidate(changeRows(changes));

    expect(describeIssues(protocol)).toEqual([expected]);
    expect(protocol.validation.issues[0].code).toBe(code);
  });

  it("reports a missing cap number and the foul that no player gets", () => {
    const protocol = revalidate(changeRows({ 1: { capNumber: null } }));

    expect(describeIssues(protocol)).toEqual([
      "error structure [1] Row 1: the cap number is blank or unreadable.",
      "error player_foul_counts [6] Blue #3: foul count differs (timeline 1 DQ, roster 1 X + 1 DQ).",
    ]);
  });

  it("warns about unreadable text in a score cell that may be blank", () => {
    const protocol = revalidate(changeRows({ 5: { runningScore: "1;1" } }));

    expect(describeIssues(protocol)).toEqual([
      "warning running_score_continuity [5] Row 5: running score '1;1' is unreadable.",
    ]);
  });

  it("reports a period that the match does not have", () => {
    const protocol = revalidate(changeRows({ 7: { periodNumber: 3 } }));

    expect(describeIssues(protocol)).toContain(
      "error clock_monotonic [7] Row 7: period 3 is not a period of this match.",
    );
  });

  it.each([1.5, Number.NaN])(
    "reports %d as a period that no match has",
    (periodNumber) => {
      const card = { ...PROTOCOL_ROWS[5], periodNumber, clock: null };

      const protocol = revalidate([
        ...PROTOCOL_ROWS.slice(0, 4),
        card,
        ...PROTOCOL_ROWS.slice(4),
      ]);

      expect(describeIssues(protocol)).toEqual([
        `error clock_monotonic [4] Row 4: period ${periodNumber} is not a period of this match.`,
      ]);
      expect(protocol.validation.issues[0].code).toBe("PERIOD_SEQUENCE_INVALID");
      expect(getRow(protocol, 4).needsReview).toBe(true);
    },
  );

  it("reports one misread score only once", () => {
    const protocol = revalidate(changeRows({ 0: { runningScore: "7-0" } }));

    expect(describeIssues(protocol)).toEqual([
      "error running_score_continuity [0] Row 0: running score 7-0 does not continue the timeline (expected 1-0).",
    ]);
  });

  it("lets a goal of unknown color continue the score of either team", () => {
    const protocol = revalidate(changeRows({ 7: { capColor: null } }));

    const codes = protocol.validation.issues.map(({ code }) => code);
    expect(codes).toContain("CAP_COLOR_MISSING");
    expect(codes).not.toContain("RUNNING_SCORE_MISMATCH");
  });

  it.each<[string, RowChanges, string]>([
    [
      "first",
      { 0: { clock: "1:00" } },
      "error clock_monotonic [0] Row 0: clock 1:00 breaks the countdown of period 1 (previous none, next 5:42).",
    ],
    [
      "last",
      { 7: { clock: "3:00" } },
      "error clock_monotonic [7] Row 7: clock 3:00 breaks the countdown of period 2 (previous 2:20, next none).",
    ],
  ])(
    "names no neighbour for the %s row of a period",
    (_position, changes, expected) => {
      const protocol = revalidate(changeRows(changes));

      expect(describeIssues(protocol)).toEqual([expected]);
    },
  );

  it.each([
    ["2:20", "2:20"],
    [null, "None"],
  ])(
    "warns when a player who was dismissed at %s acts again",
    (clock, expected) => {
      const protocol = revalidate(
        changeRows({
          6: { clock },
          7: { capColor: "blue", capNumber: 3 },
        }),
      );

      expect(describeIssues(protocol)).toContain(
        `warning player_foul_counts [7] Row 7: blue #3 acts after leaving the match in period 2 at ${expected} (row 6).`,
      );
    },
  );

  it("suggests an unrealized penalty for an unreadable answer to a penalty", () => {
    const rows = changeRows({ 3: { actionCode: "UNKNOWN", runningScore: null } });

    const protocol = revalidate(rows);

    expect(getRow(protocol, 3)).toMatchObject({
      actionCode: "UNKNOWN",
      suggestedActionCode: "НР",
      needsReview: true,
    });
  });

  it.each<[string, RowChanges]>([
    ["has a score", { 3: { actionCode: "UNKNOWN" } }],
    [
      "happens at another clock",
      { 3: { actionCode: "UNKNOWN", runningScore: null, clock: "3:14" } },
    ],
    [
      "belongs to the fouling team",
      { 3: { actionCode: "UNKNOWN", runningScore: null, capColor: "white" } },
    ],
  ])("suggests nothing when the unreadable row %s", (_reason, changes) => {
    const protocol = revalidate(changeRows(changes));

    expect(getRow(protocol, 3).suggestedActionCode).toBeNull();
  });
});

describe("protocol issues caused by the tables around the timeline", () => {
  it.each<[ProtocolIssueCode, (protocol: ProtocolParseResponse) => void, string]>([
    [
      "PERIOD_SCORE_MISMATCH",
      ({ scoreSummary }) => {
        scoreSummary.white.goalsByPeriod = [2, 1];
      },
      "error running_score_continuity [] Period 1: the timeline has 1 white goal(s), the result table says 2.",
    ],
    [
      "FINAL_SCORE_MISMATCH",
      ({ scoreSummary }) => {
        scoreSummary.white.totalGoals = 3;
      },
      "error running_score_continuity [] The timeline has 2 white goal(s) in total, the result table says 3.",
    ],
    [
      "SCORE_SUMMARY_INCOMPLETE",
      ({ scoreSummary }) => {
        scoreSummary.blue.goalsByPeriod = [1, null];
        scoreSummary.blue.totalGoals = null;
      },
      "warning running_score_continuity [] The result table has no readable blue goals for: period 2, total.",
    ],
    [
      "ROSTER_TOTAL_MISMATCH",
      ({ rosters }) => {
        rosters.blue.totalGoalsByPeriod = [1, 1];
      },
      "warning running_score_continuity [] Period 2: the timeline has 0 blue goal(s), the roster total says 1.",
    ],
    [
      "TIMEOUT_COUNT_MISMATCH",
      ({ scoreSummary }) => {
        scoreSummary.blue.timeoutPeriods = [];
      },
      "warning structure [4] Blue timeouts differ: periods 2 on the timeline, none in the timeout boxes.",
    ],
    [
      "PLAYER_GOAL_TALLY_MISMATCH",
      ({ rosters }) => {
        rosters.white.players[0].goalsByPeriod = [1, 0];
      },
      "error player_goal_tallies [7] White #2, period 2: the timeline has 1 goal(s), the roster tally has 0 mark(s).",
    ],
    [
      "PLAYER_FOUL_TYPE_MISMATCH",
      ({ rosters }) => {
        rosters.white.players[1].foulMarks = ["X"];
      },
      "warning player_foul_counts [2] White #4: foul types differ (timeline 1 П, roster 1 X).",
    ],
    [
      "PLAYER_FOUL_COUNT_MISMATCH",
      ({ rosters }) => {
        rosters.white.players[2].foulMarks = ["X"];
      },
      "error player_foul_counts [] White #5: foul count differs (timeline none, roster 1 X).",
    ],
    [
      "CAP_COLOR_MAPPING_UNCERTAIN",
      ({ capColorMapping }) => {
        capColorMapping.source = "default_home_white";
      },
      "warning structure [0,1,2,3,4,5,6,7] Neither the team names nor the rosters identify the teams; assumed that the home team wears white caps. Pass homeCapColorHint to confirm.",
    ],
  ])("reports %s", (code, changeTables, expected) => {
    const protocol = revalidate(PROTOCOL_ROWS, changeTables);

    expect(describeIssues(protocol)).toEqual([expected]);
    expect(protocol.validation.issues[0].code).toBe(code);
  });

  it("only warns about an illegible goal tally", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.white.players[0].goalsByPeriod = [1, null];
    });

    expect(describeIssues(protocol)).toEqual([
      "warning player_goal_tallies [7] White #2, period 2: the timeline has 1 goal(s), the roster tally is unreadable.",
    ]);
  });

  it("does not compare a cap that is written on several roster rows", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.blue.players[1].capNumber = 2;
    });

    expect(describeIssues(protocol)).toEqual([
      "error player_goal_tallies [3] Blue #2: the roster has several rows with this cap, so its goal tallies cannot be checked.",
      "error player_foul_counts [] Blue #2: the roster has several rows with this cap, so its foul marks cannot be checked.",
      "error player_foul_counts [1,6] Blue #3: foul count differs (timeline 1 X + 1 DQ, roster none).",
    ]);
  });

  it("lists caps with several roster rows in the order of their numbers", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      const [cap2, cap3] = rosters.blue.players;
      rosters.blue.players = [cap3, cap2, cap3, cap2];
    });

    expect(describeIssues(protocol)).toEqual([
      "error player_goal_tallies [3] Blue #2: the roster has several rows with this cap, so its goal tallies cannot be checked.",
      "error player_goal_tallies [] Blue #3: the roster has several rows with this cap, so its goal tallies cannot be checked.",
      "error player_foul_counts [] Blue #2: the roster has several rows with this cap, so its foul marks cannot be checked.",
      "error player_foul_counts [1,6] Blue #3: the roster has several rows with this cap, so its foul marks cannot be checked.",
    ]);
  });

  it("compares the timeouts of a team in any written order", () => {
    const [firstGoal, ...laterRows] = PROTOCOL_ROWS;
    const timeout = { ...PROTOCOL_ROWS[4], periodNumber: 1, clock: "6:30" };

    const protocol = revalidate(
      [firstGoal, timeout, ...laterRows],
      ({ scoreSummary }) => {
        scoreSummary.blue.timeoutPeriods = [2, 1];
      },
    );

    expect(describeIssues(protocol)).toEqual([]);
  });

  it("reports a sheet without any row", () => {
    expect(describeIssues(revalidate([]))[0]).toBe(
      "error structure [] No chronological protocol row was found on the image.",
    );
  });

  it("compares shootout goals once the timeline has shootout rows", () => {
    const shootoutGoal = { ...PROTOCOL_ROWS[0], periodNumber: 3, clock: null };

    const protocol = revalidate(
      [...PROTOCOL_ROWS, shootoutGoal],
      ({ scoreSummary }) => {
        scoreSummary.white.shootoutGoals = 2;
        scoreSummary.white.totalGoals = 4;
      },
    );

    expect(describeIssues(protocol)).toEqual([
      "error running_score_continuity [] Period 3: the timeline has 1 white goal(s), the result table says 2.",
    ]);
  });
});

describe("protocol issues that depend on the match", () => {
  it("warns once when a whole team has no lineup", () => {
    const snapshot = createSnapshot({ guestLineup: [] });

    const protocol = revalidate(PROTOCOL_ROWS, undefined, snapshot);

    expect(describeIssues(protocol)).toEqual([
      "warning structure [1,3,6] The snapshot has no guest lineup; 3 guest row(s) have no lineup entry.",
    ]);
  });

  it("leaves a cap unresolved when two players wear it", () => {
    const { homeLineup } = createSnapshot();
    const snapshot = createSnapshot({
      homeLineup: homeLineup.map((player) =>
        player.number === 5 ? { ...player, number: 4 } : player,
      ),
    });

    const protocol = revalidate(PROTOCOL_ROWS, undefined, snapshot);

    expect(getRow(protocol, 2).matchLineupId).toBeNull();
    expect(protocol.validation.issues.map(({ code }) => code)).toEqual([
      "CAP_NOT_IN_LINEUP",
      "CAP_NOT_IN_LINEUP",
    ]);
  });

  it("warns about more personal fouls than allowed", () => {
    const protocol = revalidate(PROTOCOL_ROWS, undefined, withFoulLimit(1));

    expect(describeIssues(protocol)).toEqual([
      "warning player_foul_counts [1,6] Blue #3: 2 personal fouls exceed the maximum of 1.",
      "warning player_foul_counts [6] Row 6: blue #3 acts after leaving the match in period 1 at 5:42 (row 1).",
    ]);
  });

  it("knows no foul limit when the sport has none", () => {
    const protocol = revalidate(PROTOCOL_ROWS, undefined, withFoulLimit(null));

    expect(protocol.validation.issues).toEqual([]);
  });

  it("accepts roster marks that are filled up to the foul limit after a red card", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.blue.players[1].foulMarks = ["X", "X", "X"];
    });

    expect(protocol.validation.issues).toEqual([]);
    expect(protocol.unplacedRosterHints).toEqual([]);
  });

  it("accepts a circled last foul of a player who fouled out", () => {
    const protocol = revalidate(
      changeRows({ 6: { actionCode: "В" } }),
      ({ rosters }) => {
        rosters.blue.players[1].foulMarks = ["X", "CIRCLED_X"];
      },
      withFoulLimit(2),
    );

    expect(protocol.validation.issues).toEqual([]);
  });
});

describe("unplaced roster hints", () => {
  it("names the player whose foul marks have no timeline row", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.white.players[2].foulMarks = ["X"];
    });

    expect(protocol.unplacedRosterHints).toEqual([
      {
        teamSide: "home",
        capColor: "white",
        capNumber: 5,
        matchLineupId: getLineupId("home", 5),
        kind: "exclusion",
        count: 1,
        reason:
          "White #5: 1 foul mark(s) of the roster have no timeline row (timeline none, roster 1 X).",
      },
    ]);
  });

  it("gives a mixed surplus no particular kind", () => {
    const rows = PROTOCOL_ROWS.filter(({ capNumber }) => capNumber !== 3);

    const protocol = revalidate(rows);

    expect(protocol.unplacedRosterHints).toMatchObject([
      { capColor: "blue", capNumber: 3, kind: "foul", count: 2 },
    ]);
  });

  it("ignores a misread cap below 1", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.white.players[2].capNumber = 0;
      rosters.white.players[2].foulMarks = ["X"];
    });

    expect(protocol.unplacedRosterHints).toEqual([]);
  });
});

describe("cap colors", () => {
  it("swaps the teams of all rows and roster hints", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ rosters }) => {
      rosters.white.players[2].foulMarks = ["X"];
    });

    const swapped = swapCapColors(protocol, createSnapshot());

    expect(swapped.capColorMapping).toEqual({
      homeCapColor: "blue",
      guestCapColor: "white",
      source: "hint",
      confidence: 1,
    });
    expect(getRow(swapped, 0)).toMatchObject({
      capColor: "white",
      teamSide: "guest",
      matchLineupId: getLineupId("guest", 2),
    });
    expect(swapped.unplacedRosterHints).toMatchObject([
      { teamSide: "guest", matchLineupId: getLineupId("guest", 5) },
    ]);
  });

  it("restores the protocol with a second swap", () => {
    const snapshot = createSnapshot();
    const protocol = createProtocol();

    const swapped = swapCapColors(protocol, snapshot);

    expect(swapCapColors(swapped, snapshot)).toEqual(protocol);
  });

  it("drops the warning about assumed colors once they are confirmed", () => {
    const protocol = revalidate(PROTOCOL_ROWS, ({ capColorMapping }) => {
      capColorMapping.source = "default_home_white";
      capColorMapping.confidence = 0;
    });
    expect(protocol.validation.warningCount).toBe(1);

    const confirmed = confirmCapColors(protocol, createSnapshot());

    expect(confirmed).toEqual(createProtocol());
  });
});
