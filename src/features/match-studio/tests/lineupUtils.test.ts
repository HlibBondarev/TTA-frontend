import { describe, expect, it } from "vitest";
import {
  applySuggestedGoalkeepers,
  copyFirstPeriodGoalkeepers,
  formatLineupPlayer,
  getGoalkeeper,
  getSortedLineup,
  indexPlayers,
  setGoalkeeper,
  suggestGoalkeeper,
} from "../utils/lineupUtils";
import { createSnapshot, getLineupId } from "./fixtures/studioFixtures";

const snapshot = createSnapshot();
const homeGoalkeeper = getLineupId("home", 1);
const guestGoalkeeper = getLineupId("guest", 1);
const substitute = getLineupId("home", 4);

describe("lineup lookups", () => {
  it("sorts a lineup by cap number without changing the snapshot", () => {
    const reversed = createSnapshot({
      homeLineup: snapshot.homeLineup.toReversed(),
    });

    const numbers = getSortedLineup(reversed, "home").map(
      ({ number }) => number,
    );

    expect(numbers).toEqual([1, 2, 3, 4, 5]);
    expect(reversed.homeLineup[0].number).toBe(5);
  });

  it("indexes the players of both teams", () => {
    const players = indexPlayers(snapshot);

    expect(players.size).toBe(10);
    expect(players.get(getLineupId("guest", 3))?.lastName).toBe("Player3");
  });

  it("formats a player with the cap number", () => {
    expect(formatLineupPlayer(snapshot.guestLineup[1])).toBe(
      "#2 Finn Player2",
    );
  });
});

describe("suggestGoalkeeper", () => {
  it("finds the player with the goalkeeper position", () => {
    expect(suggestGoalkeeper(snapshot, "home")?.id).toBe(homeGoalkeeper);
  });

  it("finds nobody in a lineup without a goalkeeper", () => {
    const fieldPlayers = createSnapshot({
      homeLineup: snapshot.homeLineup.slice(1),
    });

    expect(suggestGoalkeeper(fieldPlayers, "home")).toBeUndefined();
  });
});

describe("goalkeepers by period", () => {
  it("sets one side of a period and keeps the other", () => {
    const goalkeepers = setGoalkeeper(
      setGoalkeeper({}, 2, "home", homeGoalkeeper),
      2,
      "guest",
      guestGoalkeeper,
    );

    expect(goalkeepers).toEqual({
      "2": {
        homeGoalkeeperLineupId: homeGoalkeeper,
        guestGoalkeeperLineupId: guestGoalkeeper,
      },
    });
    expect(getGoalkeeper(goalkeepers, 2, "home")).toBe(homeGoalkeeper);
    expect(getGoalkeeper(goalkeepers, 1, "home")).toBeNull();
  });

  it("copies period 1 to every period", () => {
    const goalkeepers = setGoalkeeper(
      setGoalkeeper({}, 1, "home", substitute),
      2,
      "guest",
      guestGoalkeeper,
    );

    const copied = copyFirstPeriodGoalkeepers(goalkeepers, [1, 2, 3]);

    expect(getGoalkeeper(copied, 3, "home")).toBe(substitute);
    expect(getGoalkeeper(copied, 2, "guest")).toBeNull();
  });

  it("clears every period when period 1 has no goalkeepers", () => {
    const goalkeepers = setGoalkeeper({}, 2, "home", substitute);

    const copied = copyFirstPeriodGoalkeepers(goalkeepers, [1, 2]);

    expect(getGoalkeeper(copied, 2, "home")).toBeNull();
  });

  it("fills only the empty selections with the suggestions", () => {
    const goalkeepers = setGoalkeeper({}, 1, "home", substitute);

    const filled = applySuggestedGoalkeepers(goalkeepers, [1, 2], snapshot);

    expect(getGoalkeeper(filled, 1, "home")).toBe(substitute);
    expect(getGoalkeeper(filled, 2, "home")).toBe(homeGoalkeeper);
    expect(getGoalkeeper(filled, 1, "guest")).toBe(guestGoalkeeper);
  });

  it("skips a team without a suggestion", () => {
    const filled = applySuggestedGoalkeepers(
      {},
      [1],
      createSnapshot({ guestLineup: [] }),
    );

    expect(getGoalkeeper(filled, 1, "home")).toBe(homeGoalkeeper);
    expect(getGoalkeeper(filled, 1, "guest")).toBeNull();
  });
});
