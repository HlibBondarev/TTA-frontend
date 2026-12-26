import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReviewEdits } from "../hooks/useReviewEdits";
import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import {
  deleteAnchor,
  deleteEvents,
  addEvent,
  editEvent,
  type ReviewContent,
} from "../utils/reviewEditUtils";
import { createDraft, createGoalPair } from "./fixtures/draftFixtures";
import { PROJECT_ID } from "./fixtures/studioFixtures";

const ITEM = `tta-match-studio-review:${PROJECT_ID}`;
const [GOAL, CONCEDED] = createGoalPair(5, 100);
const ANCHOR_ID = "PeriodStart-1-10";
const DRAFT = createDraft({ events: [GOAL, CONCEDED] });
const NEXT_REVISION = { ...DRAFT, revision: 2 };

const renderEditor = (
  draft: StudioAnalysisDraft | null = DRAFT,
  projectId = PROJECT_ID,
) => {
  const { result, rerender, unmount } = renderHook(
    (current: StudioAnalysisDraft | null) => useReviewEdits(projectId, current),
    { initialProps: draft },
  );
  const edit = (
    label: string,
    change: (content: ReviewContent) => ReviewContent,
    mergeKey?: string,
  ) => act(() => result.current.edit(label, change, mergeKey));
  return {
    get: () => result.current,
    edit,
    /** Changes the score of the home team like a text field does. */
    typeScore: (homeScore: string) =>
      edit(
        "Home Score",
        (content) => ({ ...content, matchFields: { homeScore } }),
        "score",
      ),
    rerender,
    unmount,
  };
};

const confirmGoal = (content: ReviewContent) =>
  editEvent(content, GOAL.id, { resolvedCapNumber: 7 });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useReviewEdits: history", () => {
  it("starts with the draft of the engine", () => {
    const { get } = renderEditor();

    expect(get()).toMatchObject({
      content: { events: DRAFT.events, matchFields: {} },
      hasEdits: false,
      hasUnpublishedEdits: false,
      notice: null,
      undoLabel: null,
    });
    expect(localStorage.getItem(ITEM)).toBeNull();
  });

  it("takes changes back one after the other", () => {
    const { get, edit } = renderEditor();
    edit("Player #7", confirmGoal);
    edit("Delete Goal", (content) => deleteEvents(content, [GOAL.id]));
    expect(get()).toMatchObject({
      hasEdits: true,
      hasUnpublishedEdits: true,
      undoLabel: "Delete Goal",
    });
    expect(get().content.events).toHaveLength(1);

    act(() => get().undo());
    expect(get().undoLabel).toBe("Player #7");
    expect(get().content.events[0].resolvedCapNumber).toBe(7);
    act(() => get().undo());

    expect(get()).toMatchObject({ hasEdits: false, undoLabel: null });
    expect(localStorage.getItem(ITEM)).toBeNull();
    act(() => get().undo());
    expect(get().content.events).toEqual(DRAFT.events);
  });

  it("takes everything back that was typed into one field", () => {
    const { get, edit, typeScore } = renderEditor();
    typeScore("1");
    typeScore("12");
    edit("Player #7", confirmGoal);
    typeScore("125");
    expect(get().content.matchFields).toEqual({ homeScore: "125" });

    act(() => get().undo());
    expect(get().content.matchFields).toEqual({ homeScore: "12" });
    act(() => get().undo());
    act(() => get().undo());

    expect(get().hasEdits).toBe(false);
  });

  it("returns to the draft for good", () => {
    const { get, edit } = renderEditor();
    edit("Player #7", confirmGoal);

    act(() => get().reset());

    expect(get()).toMatchObject({
      hasEdits: false,
      hasUnpublishedEdits: false,
      undoLabel: null,
    });
    expect(localStorage.getItem(ITEM)).toBeNull();
  });
});

describe("useReviewEdits: storage", () => {
  it("restores the edits of the same revision", () => {
    const added = { ...GOAL, id: "added", mirroredEventId: null };
    const { get, edit, typeScore, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    edit("Add", (content) => addEvent(content, added));
    edit("Delete", (content) => deleteEvents(content, [CONCEDED.id]));
    edit("Delete anchor", (content) => deleteAnchor(content, ANCHOR_ID));
    typeScore("4");
    const { content } = get();
    unmount();

    const reopened = renderEditor().get();

    expect(reopened.content).toEqual(content);
    expect(reopened.content.events.map(({ id }) => id)).toEqual([
      GOAL.id,
      "added",
    ]);
    expect(reopened).toMatchObject({
      notice: "restored",
      hasEdits: true,
      hasUnpublishedEdits: true,
      undoLabel: null,
    });
  });

  it.each([
    ["another revision", NEXT_REVISION],
    ["another analysis", { ...DRAFT, draftId: "draft-2" }],
  ])("discards the edits of %s", (_name, draft) => {
    const { edit, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    unmount();

    const { get } = renderEditor(draft);

    expect(get()).toMatchObject({ notice: "discarded", hasEdits: false });
    expect(get().content.events).toEqual(DRAFT.events);
    expect(localStorage.getItem(ITEM)).toBeNull();
    act(() => get().dismissNotice());
    expect(get().notice).toBeNull();
  });

  it("starts again when the draft gets another revision", () => {
    const { get, edit, rerender } = renderEditor();
    edit("Player #7", confirmGoal);

    rerender(NEXT_REVISION);

    expect(get()).toMatchObject({
      notice: "discarded",
      hasEdits: false,
      undoLabel: null,
    });
    expect(localStorage.getItem(ITEM)).toBeNull();
  });

  it("says nothing about another revision if there were no edits", () => {
    const { get, rerender } = renderEditor();

    rerender(NEXT_REVISION);

    expect(get().notice).toBeNull();
  });

  it.each(["{", "[]", '{"version":2}', '{"version":1,"draftId":"draft-1"}'])(
    "discards what it cannot read: %s",
    (item) => {
      localStorage.setItem(ITEM, item);

      const { get } = renderEditor();

      expect(get()).toMatchObject({ notice: "discarded", hasEdits: false });
      expect(localStorage.getItem(ITEM)).toBeNull();
    },
  );

  it("keeps the edits of two projects apart", () => {
    const { edit } = renderEditor();
    edit("Player #7", confirmGoal);

    expect(renderEditor(DRAFT, "another-project").get()).toMatchObject({
      notice: null,
      hasEdits: false,
    });
  });

  it("goes on without the storage and tells that nothing is stored", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { get, edit } = renderEditor();
    expect(get().isStored).toBe(true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });

    edit("Player #7", confirmGoal);

    expect(get()).toMatchObject({ isStored: false, hasEdits: true });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("waits for a draft", () => {
    const { get, rerender } = renderEditor(null);
    expect(get()).toMatchObject({
      content: { events: [], timeAnchors: [], matchFields: {} },
      hasEdits: false,
    });

    rerender(DRAFT);

    expect(get().content.events).toEqual(DRAFT.events);
  });
});

describe("useReviewEdits: publishing", () => {
  it("has nothing left to publish until the next change", () => {
    const { get, edit } = renderEditor();
    edit("Player #7", confirmGoal);

    act(() => get().markPublished(get().content));
    expect(get()).toMatchObject({ hasEdits: true, hasUnpublishedEdits: false });
    edit("Delete", (content) => deleteEvents(content, [GOAL.id]));
    expect(get().hasUnpublishedEdits).toBe(true);
    act(() => get().undo());

    expect(get().hasUnpublishedEdits).toBe(false);
  });

  it("remembers a published review after a reload", () => {
    const { get, edit, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    act(() => get().markPublished(get().content));
    unmount();

    expect(renderEditor().get()).toMatchObject({
      notice: "restored",
      hasEdits: true,
      hasUnpublishedEdits: false,
    });
  });
});
