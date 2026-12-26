import { describe, expect, it } from "vitest";
import { WATER_POLO_EVENT_IDS as IDS } from "../utils/eventDefinitionIds";
import {
  findActorSighting,
  getActorLoupeBox,
  getFrameSize,
  getSelectedBox,
  toActorBox,
  toFramePoint,
} from "../utils/frameGeometry";
import { createDraft, createDraftEvent } from "./fixtures/draftFixtures";
import { createStitchedState, createStitchState } from "./fixtures/studioFixtures";

describe("box of the actor", () => {
  it("is read from two corners", () => {
    expect(toActorBox([0.4, 0.5, 0.45, 0.62])).toEqual({
      x: 0.4,
      y: 0.5,
      w: 0.05,
      h: 0.12,
    });
  });

  it("is cut off at the edge of the frame", () => {
    expect(toActorBox([-0.1, 0.9, 0.2, 1.3])).toEqual({
      x: 0,
      y: 0.9,
      w: 0.2,
      h: 0.1,
    });
  });

  it.each([
    ["nothing", null],
    ["too few numbers", [0.1, 0.2, 0.3]],
    ["corners in the wrong order", [0.5, 0.5, 0.4, 0.6]],
    ["a box without any height", [0.1, 0.5, 0.4, 0.5]],
    ["a box outside of the frame", [1.1, 0.1, 1.4, 0.5]],
  ])("does not exist for %s", (_name, corners) => {
    expect(toActorBox(corners)).toBeNull();
  });

  it("belongs to the time of the analysis", () => {
    const actorBboxNormalized = [0.4, 0.5, 0.5, 0.6];
    const seen = createDraftEvent(IDS.steal, "home", 4, 50, {
      actorBboxNormalized,
    });
    const unseen = { ...seen, id: "unseen", actorBboxNormalized: null };
    const untimed = { ...seen, id: "untimed", videoTimeSec: null };
    const events = [seen, unseen, untimed];

    expect(findActorSighting(events, seen.id)).toEqual({
      box: { x: 0.4, y: 0.5, w: 0.1, h: 0.1 },
      videoTimeSec: 50,
    });
    expect(findActorSighting(events, "unseen")).toBeNull();
    expect(findActorSighting(events, "untimed")).toBeNull();
    expect(findActorSighting(events, undefined)).toBeNull();
  });
});

describe("region of the Loupe", () => {
  it("shows the actor with as much again around", () => {
    expect(getActorLoupeBox({ x: 0.4, y: 0.4, w: 0.1, h: 0.2 })).toEqual({
      x: 0.35,
      y: 0.3,
      w: 0.2,
      h: 0.4,
    });
  });

  it("is never too small to recognize something", () => {
    expect(getActorLoupeBox({ x: 0.49, y: 0.49, w: 0.02, h: 0.02 })).toEqual({
      x: 0.45,
      y: 0.45,
      w: 0.1,
      h: 0.1,
    });
  });

  it("moves into the frame at its edges", () => {
    expect(getActorLoupeBox({ x: 0, y: 0.9, w: 0.1, h: 0.1 })).toEqual({
      x: 0,
      y: 0.8,
      w: 0.2,
      h: 0.2,
    });
    expect(getActorLoupeBox({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 })).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
  });

  it("surrounds the point of a click", () => {
    const point = { x: 0.5, y: 0.5 };

    expect(getSelectedBox(point, point)).toEqual({
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.2,
    });
    expect(
      getSelectedBox({ x: 0.98, y: 0.02 }, { x: 0.985, y: 0.02 }),
    ).toEqual({ x: 0.8, y: 0, w: 0.2, h: 0.2 });
  });

  it("is exactly the rectangle of a drag in any direction", () => {
    const box = { x: 0.2, y: 0.3, w: 0.4, h: 0.1 };

    expect(getSelectedBox({ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.4 })).toEqual(box);
    expect(getSelectedBox({ x: 0.6, y: 0.4 }, { x: 0.2, y: 0.3 })).toEqual(box);
  });

  it("is widened if the drag was nearly a line", () => {
    expect(getSelectedBox({ x: 0.2, y: 0.5 }, { x: 0.6, y: 0.5 })).toEqual({
      x: 0.2,
      y: 0.48,
      w: 0.4,
      h: 0.04,
    });
  });
});

describe("points of the frame", () => {
  const frame = { width: 1920, height: 1080 };

  it("follow the mouse over the whole area", () => {
    const area = { left: 100, top: 50, width: 960, height: 540 };

    expect(toFramePoint({ clientX: 580, clientY: 185 }, area, frame)).toEqual({
      x: 0.5,
      y: 0.25,
    });
    expect(toFramePoint({ clientX: 0, clientY: 900 }, area, frame)).toEqual({
      x: 0,
      y: 1,
    });
  });

  it("leave out the bars beside the frame", () => {
    const wide = { left: 0, top: 0, width: 1160, height: 540 };
    const tall = { left: 0, top: 0, width: 960, height: 740 };

    expect(toFramePoint({ clientX: 100, clientY: 270 }, wide, frame)).toEqual({
      x: 0,
      y: 0.5,
    });
    expect(toFramePoint({ clientX: 480, clientY: 640 }, tall, frame)).toEqual({
      x: 0.5,
      y: 1,
    });
  });
});

describe("size of the frame", () => {
  it("is that of the stitched video, or else of the analyzed one", () => {
    const draft = createDraft();
    const metadata = { ...draft.videoMetadata, width: 1280, height: 720 };
    const analyzed = { ...draft, videoMetadata: metadata };

    expect(
      getFrameSize({ stitchState: createStitchedState() }, analyzed),
    ).toEqual({ width: 1920, height: 1080 });
    expect(
      getFrameSize({ stitchState: createStitchState() }, analyzed),
    ).toEqual({ width: 1280, height: 720 });
  });
});
