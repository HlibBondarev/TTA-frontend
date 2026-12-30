import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearReentryBox,
  loadReentryBox,
  saveReentryBox,
} from "../utils/loupePresetStorage";
import { PROJECT_ID } from "./fixtures/studioFixtures";

const ITEM = `tta-match-studio-reentry-box:${PROJECT_ID}`;
const BOX = { x: 0.8, y: 0.7, w: 0.2, h: 0.3 };

beforeEach(() => localStorage.clear());

afterEach(() => vi.restoreAllMocks());

describe("re-entry box", () => {
  it("is kept for its project only", () => {
    expect(loadReentryBox(PROJECT_ID)).toBeNull();

    expect(saveReentryBox(PROJECT_ID, BOX)).toBe(true);

    expect(loadReentryBox(PROJECT_ID)).toEqual(BOX);
    expect(loadReentryBox("another-project")).toBeNull();
    expect(clearReentryBox(PROJECT_ID)).toBe(true);
    expect(loadReentryBox(PROJECT_ID)).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it("may touch the edge of the frame in spite of rounded sides", () => {
    const box = { x: 0.7, y: 0.1, w: 0.3000001, h: 0.2 };

    expect(saveReentryBox(PROJECT_ID, box)).toBe(true);

    expect(loadReentryBox(PROJECT_ID)).toEqual(box);
  });

  it.each([
    ["no JSON", "{x:"],
    ["no object", "5"],
    ["nothing", "null"],
    ["a list", "[0.1,0.1,0.2,0.2]"],
    ["a missing side", '{"x":0.1,"y":0.1,"w":0.2}'],
    ["a text", '{"x":"0.1","y":0.1,"w":0.2,"h":0.2}'],
    ["an infinite number", '{"x":1e999,"y":0.1,"w":0.2,"h":0.2}'],
    ["a negative corner", '{"x":-0.1,"y":0.1,"w":0.2,"h":0.2}'],
    ["a corner outside of the frame", '{"x":0.1,"y":1.1,"w":0.2,"h":0.2}'],
    ["no width", '{"x":0.1,"y":0.1,"w":0,"h":0.2}'],
    ["no height", '{"x":0.1,"y":0.1,"w":0.2,"h":0}'],
    ["too large a width", '{"x":0.9,"y":0.1,"w":0.2,"h":0.2}'],
    ["too large a height", '{"x":0.1,"y":0.9,"w":0.2,"h":0.2}'],
  ])("is ignored if the stored item has %s", (_name, item) => {
    localStorage.setItem(ITEM, item);

    expect(loadReentryBox(PROJECT_ID)).toBeNull();
  });

  it("keeps nothing but the sides of the box", () => {
    localStorage.setItem(ITEM, JSON.stringify({ ...BOX, extra: "text" }));

    expect(loadReentryBox(PROJECT_ID)).toEqual(BOX);
  });

  it.each([
    { ...BOX, x: Number.NaN },
    { ...BOX, w: Number.POSITIVE_INFINITY },
    { ...BOX, w: 0.5 },
  ])("is not stored if it is no part of the frame: %j", (box) => {
    expect(saveReentryBox(PROJECT_ID, box)).toBe(false);

    expect(localStorage).toHaveLength(0);
  });

  it("does without a storage that is blocked", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const refuse = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);

    expect(loadReentryBox(PROJECT_ID)).toBeNull();
    expect(saveReentryBox(PROJECT_ID, BOX)).toBe(false);
    expect(clearReentryBox(PROJECT_ID)).toBe(false);
  });

  it("tells that a box could not be removed, which is still stored then", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    saveReentryBox(PROJECT_ID, BOX);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
      throw new DOMException("Blocked", "SecurityError");
    });

    expect(clearReentryBox(PROJECT_ID)).toBe(false);
    expect(loadReentryBox(PROJECT_ID)).toEqual(BOX);
    expect(clearReentryBox(PROJECT_ID)).toBe(true);

    expect(loadReentryBox(PROJECT_ID)).toBeNull();
  });
});
