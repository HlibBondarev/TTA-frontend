import { describe, expect, it } from "vitest";
import type { MatchStudioSnapshotResponse } from "../types/studioEngineTypes";
import {
  buildCreateRequest,
  formatProjectMode,
  getDefaultMode,
  getSidesWithLineup,
} from "../utils/projectModeUtils";

const player = { id: "player-1", number: 1 };

describe("getSidesWithLineup", () => {
  it.each<[string, MatchStudioSnapshotResponse, string[]]>([
    ["both", { homeLineup: [player], guestLineup: [player] }, ["home", "guest"]],
    ["home only", { homeLineup: [player], guestLineup: [] }, ["home"]],
    ["guest only", { homeLineup: null, guestLineup: [player] }, ["guest"]],
    ["none", {}, []],
  ])("finds the teams with a lineup: %s", (_case, snapshot, expected) => {
    expect(getSidesWithLineup(snapshot)).toEqual(expected);
  });
});

describe("getDefaultMode", () => {
  it("prefers the dual-team mode", () => {
    expect(getDefaultMode(["home", "guest"])).toEqual({
      mode: "dual_team",
      singleTeamSide: null,
    });
  });

  it("falls back to the team that has a lineup", () => {
    expect(getDefaultMode(["guest"])).toEqual({
      mode: "single_team",
      singleTeamSide: "guest",
    });
  });

  it("offers no mode without any lineup", () => {
    expect(getDefaultMode([])).toBeNull();
  });
});

describe("formatProjectMode", () => {
  it.each([
    [{ mode: "dual_team", singleTeamSide: null } as const, "Dual-Team"],
    [
      { mode: "single_team", singleTeamSide: "home" } as const,
      "Single-Team (Home)",
    ],
    [{ mode: "single_team", singleTeamSide: null } as const, "Single-Team"],
  ])("formats %o", (choice, expected) => {
    expect(formatProjectMode(choice)).toBe(expected);
  });
});

describe("buildCreateRequest", () => {
  it("passes the snapshot on unchanged", () => {
    const snapshot = { homeLineup: [player] };

    const request = buildCreateRequest(snapshot, {
      mode: "single_team",
      singleTeamSide: "home",
    });

    expect(request.studioSnapshot).toBe(snapshot);
    expect(request).toEqual({
      studioSnapshot: snapshot,
      mode: "single_team",
      singleTeamSide: "home",
    });
  });
});
