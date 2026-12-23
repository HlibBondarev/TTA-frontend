import { describe, expect, it } from "vitest";
import { isDeepEqual } from "../utils/deepEqual";
import { dropSavedEdits, getChangedFields } from "../utils/projectEditUtils";
import {
  createClip,
  createProject,
  createProtocol,
  getLineupId,
} from "./fixtures/studioFixtures";

describe("isDeepEqual", () => {
  it.each<[string, unknown, unknown, boolean]>([
    ["equal primitives", 1, 1, true],
    ["different primitives", 1, "1", false],
    ["null and an object", null, {}, false],
    ["objects with another key order", { a: 1, b: [2] }, { b: [2], a: 1 }, true],
    ["a different nested value", { a: { b: 1 } }, { a: { b: 2 } }, false],
    ["a missing key", { a: undefined }, { b: undefined }, false],
    ["a different number of keys", { a: 1 }, { a: 1, b: 2 }, false],
    ["arrays in another order", [1, 2], [2, 1], false],
    ["an array and an object", [], {}, false],
  ])("compares %s", (_case, first, second, expected) => {
    expect(isDeepEqual(first, second)).toBe(expected);
  });
});

describe("getChangedFields", () => {
  it("contains only fields that differ from the saved project", () => {
    const project = createProject();
    const homeCaptainLineupId = getLineupId("home", 4);

    const changes = getChangedFields(project, {
      periodClips: [createClip(1, 0)],
      homeCaptainLineupId,
    });

    expect(changes).toEqual({ homeCaptainLineupId });
  });

  it("keeps an explicit null, which clears a field", () => {
    const project = createProject({ protocol: createProtocol() });

    expect(getChangedFields(project, { protocol: null })).toEqual({
      protocol: null,
    });
  });
});

describe("dropSavedEdits", () => {
  it("keeps a field that was edited again while it was being saved", () => {
    const savedClips = [createClip(1, 0)];
    const newerClips = [createClip(1, 0), createClip(1, 1)];

    const edits = dropSavedEdits(
      { periodClips: newerClips, guestCaptainLineupId: null },
      { periodClips: savedClips, guestCaptainLineupId: null },
    );

    expect(edits).toEqual({ periodClips: newerClips });
  });
});
