import { describe, expect, it } from "vitest";
import type { StudioPresence } from "../types/studioEngineTypes";
import {
  applyOutAtDisqualification,
  applyPlayerIn,
  applyPlayerOut,
  applyStartingLineup,
  applySubstitutionSwap,
  clampToRange,
  clearTeamPeriod,
  getCoveredRange,
  getLineupAt,
  getPeriodEndingLineup,
  getSubstitutionLog,
  getTeamPresences,
  MIN_PRESENCE_SEC,
  moveSubstitution,
  removeSubstitution,
  type PresenceChange,
  type PresenceScope,
} from "../utils/presenceTimelineUtils";
import { parseTimestampUs, roundToMs } from "../utils/videoTimeUtils";
import {
  createPresence,
  createStartingPresences,
  VIDEO_START,
} from "./fixtures/draftFixtures";
import { getLineupId } from "./fixtures/studioFixtures";

const CAPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const id = (capNumber: number) => getLineupId("home", capNumber);
const NOT_IN_WATER = {
  error: "The player is not in the water at this moment.",
};

const createScope = (
  presences: readonly StudioPresence[],
  changes: Partial<PresenceScope> = {},
): PresenceScope => ({
  presences,
  lineupIds: new Set(CAPS.map(id)),
  period: { periodNumber: 1, shownFromSec: 0, startSec: 10, endSec: 580 },
  videoStartUtc: VIDEO_START,
  ...changes,
});

const getPresences = (change: PresenceChange): StudioPresence[] => {
  if ("error" in change) throw new Error(change.error);
  return change.presences;
};

/** Shows the times of a team as `cap: in-out`, by cap number and time. */
const describeTimes = (presences: readonly StudioPresence[]): string[] =>
  presences
    .map((presence) => ({
      cap: Number(presence.matchLineupId.slice(-2)),
      ...presence,
    }))
    .toSorted((a, b) => a.cap - b.cap || a.timeInVideoSec - b.timeInVideoSec)
    .map(
      ({ cap, timeInVideoSec, timeOutVideoSec }) =>
        `${cap}: ${timeInVideoSec}-${timeOutVideoSec}`,
    );

const describeCap = (presence: StudioPresence | null) =>
  presence ? Number(presence.matchLineupId.slice(-2)) : "-";

const describeLog = (scope: PresenceScope): string[] =>
  getSubstitutionLog(scope).map(
    ({ timeSec, outgoing, incoming }) =>
      `${timeSec}: ${describeCap(outgoing)} > ${describeCap(incoming)}`,
  );

/** Applies changes one after the other. */
const applyAll = (
  scope: PresenceScope,
  ...changes: ((scope: PresenceScope) => PresenceChange)[]
): PresenceScope => {
  let current = scope;
  for (const change of changes) {
    current = { ...current, presences: getPresences(change(current)) };
  }
  return current;
};

const swap =
  (outgoing: number, incoming: number, timeSec: number) =>
  (scope: PresenceScope) =>
    applySubstitutionSwap(scope, id(outgoing), id(incoming), timeSec);
const out = (cap: number, timeSec: number) => (scope: PresenceScope) =>
  applyPlayerOut(scope, id(cap), timeSec);
const comeIn = (cap: number, timeSec: number) => (scope: PresenceScope) =>
  applyPlayerIn(scope, id(cap), timeSec);
const move = (index: number, timeSec: number) => (scope: PresenceScope) =>
  moveSubstitution(scope, getSubstitutionLog(scope)[index], timeSec);
const remove = (index: number) => (scope: PresenceScope) =>
  removeSubstitution(scope, getSubstitutionLog(scope)[index]);

const TWO_PLAYERS = createScope(createStartingPresences("home", [1, 2]));

describe("starting lineup", () => {
  it("lets the chosen players play the whole period", () => {
    const presences = getPresences(
      applyStartingLineup(createScope([]), [id(1), id(2)]),
    );

    expect(presences).toEqual([
      {
        id: expect.any(String),
        matchLineupId: id(1),
        periodNumber: 1,
        timeInVideoSec: 10,
        timeOutVideoSec: 580,
        timeIn: "2026-12-05T10:00:10Z",
        timeOut: "2026-12-05T10:09:40Z",
        confidence: 1,
        source: "manual_studio",
      },
      expect.objectContaining({ matchLineupId: id(2) }),
    ]);
    expect(presences[0].id).not.toBe(presences[1].id);
  });

  it("replaces what was entered, but not other teams and periods", () => {
    const others = [
      createPresence("guest", 1, 10, 580),
      createPresence("home", 1, 620, 1190, 2),
    ];
    const scope = createScope([...others, createPresence("home", 5, 10, 580)]);

    const presences = getPresences(applyStartingLineup(scope, [id(1)]));

    expect(presences.slice(0, 2)).toEqual(others);
    expect(describeTimes(presences.slice(2))).toEqual(["1: 10-580"]);
  });

  it("can be cleared again", () => {
    const guest = createPresence("guest", 1, 10, 580);
    const scope = createScope([guest, ...TWO_PLAYERS.presences]);

    expect(clearTeamPeriod(scope)).toEqual({ presences: [guest] });
  });
});

describe("applySubstitutionSwap", () => {
  it("lets both players share the moment", () => {
    const [outgoing, , incoming] = applyAll(
      TWO_PLAYERS,
      swap(1, 8, 204.533),
    ).presences.toSorted((a, b) => a.timeInVideoSec - b.timeInVideoSec);

    expect(outgoing).toMatchObject({
      matchLineupId: id(1),
      timeInVideoSec: 10,
      timeOutVideoSec: 204.533,
    });
    expect(incoming).toMatchObject({
      matchLineupId: id(8),
      timeInVideoSec: 204.533,
      timeOutVideoSec: 580,
    });
    expect(incoming.timeInVideoSec).toBe(outgoing.timeOutVideoSec);
    expect(incoming.timeIn).toBe(outgoing.timeOut);
    expect(incoming.timeIn).toBe("2026-12-05T10:03:24.533000Z");
  });

  it("gives the substitute only the time that was left for the other player", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 400), swap(1, 9, 200));

    expect(describeTimes(scope.presences)).toEqual([
      "1: 10-200",
      "2: 10-580",
      "8: 400-580",
      "9: 200-400",
    ]);
    expect(describeLog(scope)).toEqual(["200: 1 > 9", "400: 9 > 8"]);
  });

  it.each([10, 10.05])(
    "corrects the starting lineup at %d seconds",
    (timeSec) => {
      const scope = applyAll(TWO_PLAYERS, swap(1, 8, timeSec));

      expect(describeTimes(scope.presences)).toEqual([
        "2: 10-580",
        "8: 10-580",
      ]);
      expect(describeLog(scope)).toEqual([]);
    },
  );

  it("replaces a substitute who has just been chosen", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), swap(8, 9, 200));

    expect(describeLog(scope)).toEqual(["200: 1 > 9"]);
  });

  it("leaves nothing behind when a swap is reversed at the same moment", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), swap(8, 1, 200));

    expect(describeTimes(scope.presences)).toEqual(["1: 10-580", "2: 10-580"]);
  });

  it("joins the times of a substitute who was due to come in later", () => {
    const scope = applyAll(TWO_PLAYERS, swap(2, 8, 400), swap(1, 8, 300));

    expect(describeTimes(scope.presences)).toEqual([
      "1: 10-300",
      "2: 10-400",
      "8: 300-580",
    ]);
  });

  it("keeps several swaps of one break apart", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), swap(2, 9, 200));

    expect(describeLog(scope)).toEqual(["200: 1 > 8", "200: 2 > 9"]);
  });

  it.each([
    ["the player is on the bench", 3, 8, 200, NOT_IN_WATER],
    [
      "the substitute is in the water",
      1,
      2,
      200,
      { error: "The player is already in the water at this moment." },
    ],
    [
      "the period ends",
      1,
      8,
      579.95,
      { error: "There is no play time left for a change at this moment." },
    ],
  ])("is refused when %s", (_case, outgoing, incoming, timeSec, expected) => {
    expect(swap(outgoing, incoming, timeSec)(TWO_PLAYERS)).toEqual(expected);
  });
});

describe("separate out and in", () => {
  it("leaves the team a man down until the substitute comes in", () => {
    // A red card of four minutes of play: nobody replaces the player until then.
    const scope = applyAll(TWO_PLAYERS, out(1, 200), comeIn(8, 440));

    expect(describeTimes(scope.presences)).toEqual([
      "1: 10-200",
      "2: 10-580",
      "8: 440-580",
    ]);
    expect(describeLog(scope)).toEqual(["200: 1 > -", "440: - > 8"]);
    expect(getLineupAt(scope, 300)).toEqual([id(2)]);
    expect(getLineupAt(scope, 440)).toEqual([id(2), id(8)]);
  });

  it("closes the time of a disqualified player exactly at the foul", () => {
    const dqSec = 204.533333;
    const scope = applyAll(
      TWO_PLAYERS,
      (current) => applyOutAtDisqualification(current, id(1), dqSec),
      comeIn(8, 230.5),
    );
    const [outgoing] = scope.presences;

    expect(outgoing).toMatchObject({
      matchLineupId: id(1),
      timeOutVideoSec: dqSec,
      timeOut: "2026-12-05T10:03:24.533333Z",
    });
    expect(describeLog(scope)).toEqual([`${dqSec}: 1 > -`, "230.5: - > 8"]);
  });

  it("removes all later times of a disqualified player", () => {
    const scope = createScope([
      createPresence("home", 1, 10, 100),
      createPresence("home", 1, 200, 300),
      createPresence("home", 1, 400, 580),
      createPresence("home", 2, 10, 580),
    ]);

    const change = applyOutAtDisqualification(scope, id(1), 250);

    expect(describeTimes(getPresences(change))).toEqual([
      "1: 10-100",
      "1: 200-250",
      "2: 10-580",
    ]);
  });

  it("removes a player who was disqualified before the period", () => {
    const change = applyOutAtDisqualification(TWO_PLAYERS, id(1), -5);

    expect(describeTimes(getPresences(change))).toEqual(["2: 10-580"]);
  });

  it("removes a presence that has just begun", () => {
    const scope = applyAll(TWO_PLAYERS, out(1, 10.05));

    expect(describeTimes(scope.presences)).toEqual(["2: 10-580"]);
  });

  it("sends a player in for the rest of the period", () => {
    const scope = applyAll(TWO_PLAYERS, comeIn(8, 300));

    expect(describeTimes(scope.presences)).toContain("8: 300-580");
  });

  it("joins an earlier return with the planned one", () => {
    const scope = applyAll(
      TWO_PLAYERS,
      out(1, 100),
      comeIn(1, 300),
      out(1, 400),
      comeIn(1, 200),
    );

    expect(describeTimes(scope.presences)).toEqual([
      "1: 10-100",
      "1: 200-400",
      "2: 10-580",
    ]);
  });

  it("does not interrupt a player who returns at once", () => {
    const scope = applyAll(TWO_PLAYERS, out(1, 100), comeIn(1, 100.05));

    expect(describeTimes(scope.presences)).toEqual(["1: 10-580", "2: 10-580"]);
  });

  it("starts at the beginning of the period when the video is still before it", () => {
    const scope = applyAll(TWO_PLAYERS, comeIn(8, 3));

    expect(describeTimes(scope.presences)).toContain("8: 10-580");
  });

  it.each([
    ["an out of a player on the bench", out(3, 200), /not in the water/],
    ["an out at the end of the period", out(1, 580), /no play time left/],
    ["an in of a player in the water", comeIn(1, 200), /already in the water/],
    ["an in at the end of the period", comeIn(8, 579.95), /no play time left/],
  ])("refuses %s", (_case, change, message) => {
    expect(change(TWO_PLAYERS)).toEqual({
      error: expect.stringMatching(message),
    });
  });
});

describe("players in the water", () => {
  const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200));

  it.each([
    [0, [1, 2]],
    [199.9, [1, 2]],
    // At the shared moment the substitute has already taken over.
    [200, [8, 2]],
    [580, [8, 2]],
    [595, [8, 2]],
  ])("shows the lineup at %d seconds", (timeSec, caps) => {
    expect(getLineupAt(scope, timeSec)).toEqual(caps.map(id));
  });

  it("copies the lineup that ends the period without disqualified players", () => {
    const isDisqualified = (lineupId: string) => lineupId === id(2);

    expect(getPeriodEndingLineup(scope, () => false)).toEqual([id(8), id(2)]);
    expect(getPeriodEndingLineup(scope, isDisqualified)).toEqual([id(8)]);
    expect(getPeriodEndingLineup(createScope([]), () => false)).toEqual([]);
  });

  it("covers the period of the draft until somebody is entered", () => {
    expect(getCoveredRange(createScope([]))).toEqual({
      startSec: 10,
      endSec: 580,
    });
  });

  it("does not take a slightly moved border for a substitution", () => {
    // A new analysis has found the start of the period 0.4 seconds later.
    const moved = createScope(scope.presences, {
      period: { periodNumber: 1, shownFromSec: 0, startSec: 10.4, endSec: 575 },
    });

    expect(getCoveredRange(moved)).toEqual({ startSec: 10, endSec: 580 });
    expect(describeLog(moved)).toEqual(["200: 1 > 8"]);
  });

  it.each([
    ["reach over the borders by 15 seconds", 85, 595, 85, 595],
    ["reach over them by more", 84.9, 595.1, 100, 580],
    ["begin later and end earlier", 100.1, 579.9, 100, 580],
  ])(
    "covers at least the period when the presences %s",
    (_case, timeInSec, timeOutSec, startSec, endSec) => {
      const scope = createScope(
        [createPresence("home", 1, timeInSec, timeOutSec)],
        {
          period: {
            periodNumber: 1,
            shownFromSec: 0,
            startSec: 100,
            endSec: 580,
          },
        },
      );

      expect(getCoveredRange(scope)).toEqual({ startSec, endSec });
    },
  );

  it("does not end the period when the last player leaves shortly before its end", () => {
    const left = applyAll(
      createScope(createStartingPresences("home", [1])),
      out(1, 570),
    );

    expect(getCoveredRange(left)).toEqual({ startSec: 10, endSec: 580 });
    expect(getLineupAt(left, 569)).toEqual([id(1)]);
    expect(getLineupAt(left, 575)).toEqual([]);
    expect(getPeriodEndingLineup(left, () => false)).toEqual([]);
    expect(describeLog(left)).toEqual(["570: 1 > -"]);
    expect(describeTimes(applyAll(left, comeIn(1, 575)).presences)).toEqual([
      "1: 10-570",
      "1: 575-580",
    ]);
    expect(describeTimes(applyAll(left, remove(0)).presences)).toEqual([
      "1: 10-580",
    ]);
  });

  it("does not begin the period later when the first player comes in after its start", () => {
    const late = applyAll(createScope([]), comeIn(1, 20));

    expect(getCoveredRange(late)).toEqual({ startSec: 10, endSec: 580 });
    expect(getLineupAt(late, 15)).toEqual([]);
    expect(describeLog(late)).toEqual(["20: - > 1"]);
  });

  it("shows a player who only comes in during the period", () => {
    const late = createScope([createPresence("home", 1, 100, 500)]);

    expect(getCoveredRange(late)).toEqual({ startSec: 10, endSec: 580 });
    expect(describeLog(late)).toEqual(["100: - > 1", "500: 1 > -"]);
  });

  it.each([
    [5, 10],
    [100, 100],
    [900, 580],
  ])("keeps %d seconds within the period", (timeSec, expected) => {
    expect(clampToRange({ startSec: 10, endSec: 580 }, timeSec)).toBe(expected);
  });
});

describe("moveSubstitution", () => {
  it("moves both sides of a swap", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), move(0, 210.5));

    expect(describeTimes(scope.presences)).toEqual([
      "1: 10-210.5",
      "2: 10-580",
      "8: 210.5-580",
    ]);
    const [outgoing, incoming] = getTeamPresences(scope);
    expect(incoming.timeIn).toBe(outgoing.timeOut);
  });

  it.each([
    ["an out", out(1, 200), "1: 10-150"],
    ["an in", comeIn(8, 200), "8: 150-580"],
  ])("moves %s alone", (_case, change, expected) => {
    const scope = applyAll(TWO_PLAYERS, change, move(0, 150));

    expect(describeTimes(scope.presences)).toContain(expected);
  });

  it.each([
    // Player 1 returns at 400 seconds, and player 8 leaves at that moment.
    [9.9, "0:10.1", "6:39.9"],
    [400, "0:10.1", "6:39.9"],
  ])("refuses to move a swap to %d seconds", (timeSec, from, to) => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), swap(8, 1, 400));

    expect(move(0, timeSec)(scope)).toEqual({
      error: `Choose a time from ${from} to ${to}.`,
    });
  });

  it("does not move an in before the last time of the same player", () => {
    const scope = applyAll(TWO_PLAYERS, out(1, 100), comeIn(1, 300));

    expect(move(1, 100)(scope)).toEqual({
      error: "Choose a time from 1:40.1 to 9:39.9.",
    });
    expect(move(0, 300)(scope)).toEqual({
      error: "Choose a time from 0:10.1 to 4:59.9.",
    });

    // Of several earlier times, the last one counts.
    const later = applyAll(scope, out(1, 400), comeIn(1, 500));
    expect(move(3, 350)(later)).toEqual({
      error: "Choose a time from 6:40.1 to 9:39.9.",
    });
  });
});

describe("removeSubstitution", () => {
  it("restores the lineup of before", () => {
    const scope = applyAll(TWO_PLAYERS, swap(1, 8, 200), remove(0));

    expect(describeTimes(scope.presences)).toEqual(["1: 10-580", "2: 10-580"]);
  });

  it("hands the time of the substitute back only until the next swap", () => {
    const scope = applyAll(
      TWO_PLAYERS,
      swap(1, 8, 200),
      swap(8, 9, 400),
      remove(0),
    );

    expect(describeLog(scope)).toEqual(["400: 1 > 9"]);
  });

  it("lets a player stay who was only taken out", () => {
    const scope = applyAll(TWO_PLAYERS, out(1, 200), remove(0));

    expect(describeTimes(scope.presences)).toContain("1: 10-580");
  });

  it("joins an out with the return of the player", () => {
    const scope = applyAll(
      TWO_PLAYERS,
      out(1, 200),
      comeIn(1, 300),
      out(1, 400),
      remove(0),
    );

    expect(describeTimes(scope.presences)).toEqual(["1: 10-400", "2: 10-580"]);
  });

  it("removes a player who only came in", () => {
    const scope = applyAll(TWO_PLAYERS, comeIn(8, 200), remove(0));

    expect(describeTimes(scope.presences)).toEqual(["1: 10-580", "2: 10-580"]);
  });
});

describe("rules of the engine", () => {
  it("derives all timestamps from the current start of the video", () => {
    const scope = createScope(TWO_PLAYERS.presences, {
      videoStartUtc: "2026-12-05T11:00:00.250000Z",
    });

    const [first, second] = getPresences(out(1, 200)(scope));

    expect(first.timeIn).toBe("2026-12-05T11:00:10.250000Z");
    expect(second.timeOut).toBe("2026-12-05T11:09:40.250000Z");
  });

  it("holds after any sequence of changes", () => {
    // A fixed pseudo-random sequence, so that a failure can be repeated.
    let seed = 7;
    const pick = (count: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % count;
    };
    let scope = createScope(createStartingPresences("home"));
    let changeCount = 0;

    for (let step = 0; step < 1500; step += 1) {
      const timeSec = 10 + pick(11400) / 20;
      const log = getSubstitutionLog(scope);
      const changes = [
        swap(1 + pick(10), 1 + pick(10), timeSec),
        out(1 + pick(10), timeSec),
        comeIn(1 + pick(10), timeSec),
        ...(log.length > 0
          ? [move(pick(log.length), timeSec), remove(pick(log.length))]
          : []),
      ];
      const change = changes[pick(changes.length)](scope);
      if ("error" in change) continue;
      changeCount += 1;
      scope = { ...scope, presences: change.presences };

      for (const cap of CAPS) {
        const own = scope.presences
          .filter((presence) => presence.matchLineupId === id(cap))
          .toSorted((a, b) => a.timeInVideoSec - b.timeInVideoSec);
        own.forEach((presence, index) => {
          const length = presence.timeOutVideoSec - presence.timeInVideoSec;
          const previousOut = own[index - 1]?.timeOutVideoSec ?? -1;
          expect(roundToMs(length)).toBeGreaterThanOrEqual(MIN_PRESENCE_SEC);
          expect(presence.timeInVideoSec).toBeGreaterThan(previousOut);
          expect(parseTimestampUs(presence.timeOut)).toBeGreaterThan(
            parseTimestampUs(presence.timeIn),
          );
        });
      }
    }
    expect(changeCount).toBeGreaterThan(500);
  });
});
