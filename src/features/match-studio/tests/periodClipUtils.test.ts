import { describe, expect, it } from "vitest";
import type { StudioPeriodClip } from "../types/studioEngineTypes";
import {
  addClips,
  getClipPeriods,
  getClipsOfPeriod,
  hasBlankClipPath,
  moveClip,
  removeClip,
  updateClipPath,
} from "../utils/periodClipUtils";
import { createClip, createProbe } from "./fixtures/studioFixtures";

const first = createClip(1, 0);
const second = createClip(1, 1);
const third = createClip(1, 2);
const other = createClip(2, 0);
const clips = [first, second, third, other];

/** `period/order:id` of every clip, which is what the engine stitches by. */
const describeOrder = (list: readonly StudioPeriodClip[]): string[] =>
  list.map(
    ({ periodNumber, orderInPeriod, clipId }) =>
      `${periodNumber}/${orderInPeriod}:${clipId}`,
  );

describe("getClipsOfPeriod", () => {
  it("lists the parts of one period in playing order", () => {
    expect(getClipsOfPeriod([third, other, first, second], 1)).toEqual([
      first,
      second,
      third,
    ]);
    expect(getClipsOfPeriod(clips, 3)).toEqual([]);
  });
});

describe("getClipPeriods", () => {
  it("lists all periods of the match and further periods with clips", () => {
    expect(getClipPeriods(2, clips)).toEqual([1, 2]);
    expect(getClipPeriods(4, [createClip(5, 0)])).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("addClips", () => {
  it("appends new parts with ids of their own", () => {
    const result = addClips([first, other], 1, ["a.MOV", "b.MOV"]);

    expect(result.map(({ localPath }) => localPath)).toEqual([
      first.localPath,
      "a.MOV",
      "b.MOV",
      other.localPath,
    ]);
    expect(result.map(({ orderInPeriod }) => orderInPeriod)).toEqual([
      0, 1, 2, 0,
    ]);
    expect(new Set(result.map(({ clipId }) => clipId)).size).toBe(4);
    expect(result[1].probe).toBeNull();
  });
});

describe("updateClipPath", () => {
  const measured = { ...first, probe: createProbe() };

  it("drops the measurements of the old file", () => {
    const [clip] = updateClipPath([measured], measured.clipId, "new.MOV");

    expect(clip).toEqual({ ...measured, localPath: "new.MOV", probe: null });
  });

  it("keeps the measurements when the path stays the same", () => {
    const [clip] = updateClipPath(
      [measured],
      measured.clipId,
      measured.localPath,
    );

    expect(clip).toEqual(measured);
  });

  it("leaves the other clips alone", () => {
    expect(updateClipPath(clips, second.clipId, "new.MOV")).toEqual([
      first,
      { ...second, localPath: "new.MOV" },
      third,
      other,
    ]);
  });
});

describe("removeClip", () => {
  it("closes the gap in the numbering", () => {
    expect(describeOrder(removeClip(clips, first))).toEqual([
      `1/0:${second.clipId}`,
      `1/1:${third.clipId}`,
      `2/0:${other.clipId}`,
    ]);
  });
});

describe("moveClip", () => {
  it("swaps a clip with the part above or below it", () => {
    expect(describeOrder(moveClip(clips, third, -1))).toEqual([
      `1/0:${first.clipId}`,
      `1/1:${third.clipId}`,
      `1/2:${second.clipId}`,
      `2/0:${other.clipId}`,
    ]);
    expect(describeOrder(moveClip(clips, first, 1))).toEqual([
      `1/0:${second.clipId}`,
      `1/1:${first.clipId}`,
      `1/2:${third.clipId}`,
      `2/0:${other.clipId}`,
    ]);
  });

  it.each([
    ["the first part up", first, -1 as const],
    ["the last part down", third, 1 as const],
    ["an unknown clip", createClip(1, 7), 1 as const],
  ])("does not move %s", (_case, clip, offset) => {
    expect(moveClip(clips, clip, offset)).toEqual(clips);
  });
});

describe("hasBlankClipPath", () => {
  it("finds clips without a path", () => {
    expect(hasBlankClipPath(clips)).toBe(false);
    expect(hasBlankClipPath([...clips, { ...first, localPath: "  " }])).toBe(
      true,
    );
  });
});
