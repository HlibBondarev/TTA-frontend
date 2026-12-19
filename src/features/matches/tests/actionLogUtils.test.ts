import { describe, it, expect } from "vitest";
import { filterActionsByPeriod } from "../utils/actionLogUtils";
import type { ActionEntry } from "../store/matchSlice";

const makeAction = (id: string, periodNumber: number): ActionEntry => ({
  id,
  playerNumber: 1,
  actionName: "Pass",
  isPositive: true,
  timestamp: "2026-07-20T12:00:00.000Z",
  matchLineupId: "lineup-1",
  eventDefinitionId: "def-1",
  isLeadToGoal: false,
  isSynced: 0,
  periodNumber,
});

describe("filterActionsByPeriod", () => {
  it("returns only actions of the requested period and keeps their order", () => {
    const actions = [
      makeAction("a", 2),
      makeAction("b", 1),
      makeAction("c", 2),
    ];

    expect(filterActionsByPeriod(actions, 2).map((a) => a.id)).toEqual([
      "a",
      "c",
    ]);
  });

  it("returns an empty list when no action belongs to the period", () => {
    expect(filterActionsByPeriod([makeAction("a", 1)], 3)).toEqual([]);
  });
});
