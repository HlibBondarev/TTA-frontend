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
import { removeStoredReview } from "../utils/reviewStorage";
import { createDraft, createGoalPair } from "./fixtures/draftFixtures";
import { PROJECT_ID } from "./fixtures/studioFixtures";

const ITEM = `tta-match-studio-review:${PROJECT_ID}`;
const [GOAL, CONCEDED] = createGoalPair(5, 100);
const ANCHOR_ID = "PeriodStart-1-10";
const DRAFT = createDraft({ events: [GOAL, CONCEDED] });
const NEXT_REVISION = { ...DRAFT, revision: 2 };
const NEXT_ANALYSIS = {
  ...DRAFT,
  draftId: "draft-2",
  createdAt: "2026-12-06T11:00:00Z",
};
const PRESENCES = "seven players";

interface EditorInput {
  draft: StudioAnalysisDraft | null;
  presences: string;
}

/** Opens the review in a tab of its own; all tabs share the storage of the browser. */
const renderEditor = (
  draft: EditorInput["draft"] = DRAFT,
  projectId = PROJECT_ID,
  presences = PRESENCES,
) => {
  const input: EditorInput = { draft, presences };
  const { result, rerender, unmount } = renderHook(
    (current: EditorInput) =>
      useReviewEdits(projectId, current.draft, current.presences),
    { initialProps: input },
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
    /** TTA confirms what the tab shows now. */
    publish: () => {
      const { content, markPublished } = result.current;
      act(() => markPublished({ content, presencesFingerprint: presences }));
    },
    show: (changes: Partial<EditorInput>) => rerender({ ...input, ...changes }),
    unmount,
  };
};

const confirmGoal = (content: ReviewContent) =>
  editEvent(content, GOAL.id, { resolvedCapNumber: 7 });

/** Browsers send this event to every tab but the one that has changed the storage. */
const reportStorageChange = (key: string | null = ITEM) =>
  act(() => {
    globalThis.dispatchEvent(new StorageEvent("storage", { key }));
  });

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
    ["another analysis", NEXT_ANALYSIS],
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
    const { get, edit, show } = renderEditor();
    edit("Player #7", confirmGoal);

    show({ draft: NEXT_REVISION });

    expect(get()).toMatchObject({
      notice: "discarded",
      hasEdits: false,
      undoLabel: null,
    });
    expect(localStorage.getItem(ITEM)).toBeNull();
  });

  it("says nothing about another revision if there were no edits", () => {
    const { get, show } = renderEditor();

    show({ draft: NEXT_REVISION });

    expect(get().notice).toBeNull();
  });

  it("knows about earlier edits before the draft is loaded", () => {
    const { edit, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    unmount();

    expect(renderEditor(null).get()).toMatchObject({
      hasEdits: true,
      hasUnpublishedEdits: false,
    });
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
    const { get, show } = renderEditor(null);
    expect(get()).toMatchObject({
      content: { events: [], timeAnchors: [], matchFields: {} },
      hasEdits: false,
    });

    show({ draft: DRAFT });

    expect(get().content.events).toEqual(DRAFT.events);
  });
});

describe("useReviewEdits: publishing", () => {
  it("has nothing left to publish until the next change", () => {
    const { get, edit, publish } = renderEditor();
    edit("Player #7", confirmGoal);

    publish();
    expect(get()).toMatchObject({ hasEdits: true, hasUnpublishedEdits: false });
    edit("Delete", (content) => deleteEvents(content, [GOAL.id]));
    expect(get().hasUnpublishedEdits).toBe(true);
    act(() => get().undo());

    expect(get().hasUnpublishedEdits).toBe(false);
  });

  it("remembers a published review after a reload", () => {
    const { edit, publish, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    publish();
    unmount();

    expect(renderEditor().get()).toMatchObject({
      notice: "restored",
      hasEdits: true,
      hasUnpublishedEdits: false,
    });
  });

  it("still knows after a reset what TTA has", () => {
    const { get, edit, publish, unmount } = renderEditor();
    edit("Player #7", confirmGoal);
    publish();

    act(() => get().reset());
    const expected = {
      hasEdits: false,
      hasUnpublishedEdits: true,
      undoLabel: null,
      notice: null,
    };
    expect(get()).toMatchObject(expected);
    unmount();

    expect(renderEditor().get()).toMatchObject(expected);
  });

  it("compares the content with TTA, however it came about", () => {
    const { get, typeScore, publish, unmount } = renderEditor();
    typeScore("4");
    publish();
    typeScore("5");
    expect(get().hasUnpublishedEdits).toBe(true);
    typeScore("4");
    expect(get().hasUnpublishedEdits).toBe(false);
    unmount();

    expect(renderEditor().get().hasUnpublishedEdits).toBe(false);
  });

  it("notices other players in the water than TTA has", () => {
    const { get, publish, show, unmount } = renderEditor();
    publish();
    expect(get().hasUnpublishedEdits).toBe(false);

    show({ presences: "a substitution" });
    expect(get()).toMatchObject({ hasEdits: false, hasUnpublishedEdits: true });
    show({ presences: PRESENCES });
    expect(get().hasUnpublishedEdits).toBe(false);
    unmount();

    // The substitutions that were published had not been saved in the engine.
    const reopened = renderEditor(DRAFT, PROJECT_ID, "saved earlier").get();
    expect(reopened).toMatchObject({
      hasEdits: false,
      hasUnpublishedEdits: true,
      notice: null,
    });
  });

  it("forgets what TTA has with the revision, without speaking of edits", () => {
    const { publish, unmount } = renderEditor();
    publish();
    expect(localStorage.getItem(ITEM)).not.toBeNull();
    unmount();

    const { get } = renderEditor(NEXT_REVISION);

    expect(get()).toMatchObject({ notice: null, hasUnpublishedEdits: false });
    expect(localStorage.getItem(ITEM)).toBeNull();
  });
});

describe("useReviewEdits: two tabs", () => {
  it("leaves the edits of another tab alone", () => {
    const first = renderEditor();
    const second = renderEditor();
    second.typeScore("4");
    const item = localStorage.getItem(ITEM);

    first.edit("Player #7", confirmGoal);
    expect(localStorage.getItem(ITEM)).toBe(item);
    expect(first.get()).toMatchObject({
      hasStorageConflict: true,
      isStored: false,
      hasEdits: true,
    });
    act(() => first.get().reset());
    expect(localStorage.getItem(ITEM)).toBe(item);

    second.typeScore("45");
    expect(second.get()).toMatchObject({
      hasStorageConflict: false,
      isStored: true,
    });
    expect(renderEditor().get().content.matchFields).toEqual({
      homeScore: "45",
    });
  });

  it("does not let a late answer of TTA overwrite them", () => {
    const first = renderEditor();
    first.edit("Player #7", confirmGoal);
    const { content, markPublished } = first.get();
    const second = renderEditor();
    second.typeScore("4");
    const item = localStorage.getItem(ITEM);

    act(() => markPublished({ content, presencesFingerprint: PRESENCES }));

    expect(localStorage.getItem(ITEM)).toBe(item);
    expect(first.get()).toMatchObject({
      hasStorageConflict: true,
      hasUnpublishedEdits: false,
    });
  });

  it("does not bring back what another tab has taken back", () => {
    const first = renderEditor();
    first.edit("Player #7", confirmGoal);
    const second = renderEditor();
    act(() => second.get().reset());
    expect(localStorage.getItem(ITEM)).toBeNull();

    first.typeScore("4");

    expect(localStorage.getItem(ITEM)).toBeNull();
    expect(first.get().hasStorageConflict).toBe(true);
  });

  it("notices at once what another tab stores", () => {
    const first = renderEditor();
    first.typeScore("3");
    reportStorageChange();
    expect(first.get().hasStorageConflict).toBe(false);
    renderEditor().typeScore("4");

    reportStorageChange("another-item");
    expect(first.get().hasStorageConflict).toBe(false);
    reportStorageChange();

    expect(first.get().hasStorageConflict).toBe(true);
    expect(first.get().content.matchFields).toEqual({ homeScore: "3" });
  });

  it("notices that the whole storage was cleared", () => {
    const { get, typeScore } = renderEditor();
    typeScore("3");
    localStorage.clear();

    reportStorageChange(null);

    expect(get().hasStorageConflict).toBe(true);
  });

  it.each([
    ["revision", NEXT_REVISION],
    ["analysis", NEXT_ANALYSIS],
  ])("keeps the edits of a later %s", (_name, laterDraft) => {
    renderEditor(laterDraft).typeScore("4");
    const item = localStorage.getItem(ITEM);

    const { get, edit } = renderEditor(DRAFT);
    expect(get()).toMatchObject({
      hasStorageConflict: true,
      hasEdits: false,
      notice: null,
    });
    edit("Player #7", confirmGoal);

    expect(localStorage.getItem(ITEM)).toBe(item);
  });

  it("starts without a conflict with the next revision", () => {
    const first = renderEditor();
    renderEditor().typeScore("4");
    first.edit("Player #7", confirmGoal);
    expect(first.get().hasStorageConflict).toBe(true);

    first.show({ draft: NEXT_REVISION });
    first.typeScore("5");

    expect(first.get()).toMatchObject({
      hasStorageConflict: false,
      isStored: true,
    });
  });

  it("only removes the outdated record that was read", () => {
    renderEditor().typeScore("4");
    const item = localStorage.getItem(ITEM);

    removeStoredReview(PROJECT_ID, "token of an earlier record");
    expect(localStorage.getItem(ITEM)).toBe(item);
    removeStoredReview(PROJECT_ID, null);
    expect(localStorage.getItem(ITEM)).toBe(item);

    localStorage.setItem(ITEM, "not readable");
    removeStoredReview(PROJECT_ID, null);
    expect(localStorage.getItem(ITEM)).toBeNull();
  });
});
