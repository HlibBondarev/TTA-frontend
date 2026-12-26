import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useStudioDraft } from "../hooks/useStudioDraft";
import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import { createDiagnostics, createDraft } from "./fixtures/draftFixtures";
import {
  createAnalysisState,
  createEngineClientMock,
  createProject,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const FIRST_ANALYSIS = "2026-12-06T09:00:00Z";
const SECOND_ANALYSIS = "2026-12-06T10:00:00Z";

let client: EngineClientMock;

const createAnalyzed = (completedAt: string | null, hasDraft = true) =>
  createProject({
    analysisState: createAnalysisState({ hasDraft, completedAt }),
  });

const openDraft = async (project = createAnalyzed(FIRST_ANALYSIS)) => {
  const view = renderHook(({ current }) => useStudioDraft(client, current), {
    initialProps: { current: project },
  });
  await act(async () => {});
  return view;
};

/** Lets the next load wait until the test answers it. */
const holdNextLoad = () => {
  let resolve: (draft: StudioAnalysisDraft) => void = () => {};
  client.getDraft.mockImplementationOnce(
    () =>
      new Promise((onAnswer) => {
        resolve = onAnswer;
      }),
  );
  return (draft: StudioAnalysisDraft) => act(async () => resolve(draft));
};

beforeEach(() => {
  client = createEngineClientMock();
  client.getDraft.mockResolvedValue(createDraft());
});

describe("useStudioDraft", () => {
  it("loads the draft of an analyzed project", async () => {
    const answer = holdNextLoad();
    const { result } = await openDraft();
    expect(result.current).toMatchObject({ draft: null, isLoading: true });

    await answer(createDraft());

    expect(client.getDraft).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      expect.anything(),
    );
    expect(result.current).toMatchObject({
      draft: createDraft(),
      delta: null,
      errorMessage: null,
      isLoading: false,
    });
  });

  it("loads nothing before the first analysis", async () => {
    const { result } = await openDraft(createAnalyzed(null, false));

    expect(client.getDraft).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ draft: null, isLoading: false });
  });

  it("waits until a step needs the draft", async () => {
    const project = createAnalyzed(FIRST_ANALYSIS);
    const { result, rerender } = renderHook(
      ({ isNeeded }) => useStudioDraft(client, project, isNeeded),
      { initialProps: { isNeeded: false } },
    );
    await act(async () => {});
    expect(client.getDraft).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ draft: null, isLoading: false });

    rerender({ isNeeded: true });
    await act(async () => {});

    expect(client.getDraft).toHaveBeenCalledTimes(1);
    expect(result.current.draft).toEqual(createDraft());
  });

  it("loads the draft again after another analysis has ended", async () => {
    const { result, rerender } = await openDraft();

    // A queued analysis has no completion time, but the last draft is still there.
    rerender({ current: createAnalyzed(null) });
    await act(async () => {});
    expect(client.getDraft).toHaveBeenCalledTimes(1);
    expect(result.current.draft).toEqual(createDraft());

    const answer = holdNextLoad();
    rerender({ current: createAnalyzed(SECOND_ANALYSIS) });
    expect(result.current).toMatchObject({
      draft: createDraft(),
      isLoading: true,
    });
    await answer(createDraft({ draftId: "draft-2" }));

    expect(client.getDraft).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({
      draft: { draftId: "draft-2" },
      delta: null,
      isLoading: false,
    });
  });

  it("explains a failed load, keeps the last draft and tries again", async () => {
    const { result } = await openDraft();
    client.getDraft.mockRejectedValueOnce(new Error("Cannot reach it."));

    act(() => result.current.reload());
    await act(async () => {});
    expect(result.current).toMatchObject({
      draft: createDraft(),
      errorMessage: "Cannot reach it.",
      isLoading: false,
    });

    act(() => result.current.reload());
    await act(async () => {});
    expect(result.current.errorMessage).toBeNull();
  });

  it("tells what a re-attribution has changed", async () => {
    const { result } = await openDraft();
    const updated = createDraft({
      revision: 2,
      diagnostics: createDiagnostics({
        resolvedActorCount: 120,
        unresolvedActorCount: 14,
      }),
    });

    act(() => result.current.applyDraft(updated));

    const delta = {
      before: {
        revision: 1,
        resolvedActorCount: 110,
        unresolvedActorCount: 24,
        warningCount: 0,
      },
      after: {
        revision: 2,
        resolvedActorCount: 120,
        unresolvedActorCount: 14,
        warningCount: 0,
      },
    };
    expect(result.current).toMatchObject({ draft: updated, delta });

    // The same revision again changes nothing, and an older one is ignored.
    act(() => result.current.applyDraft(createDraft({ ...updated })));
    expect(result.current.delta).toEqual(delta);
    act(() => result.current.applyDraft(createDraft()));
    expect(result.current).toMatchObject({ draft: updated, delta });
  });

  it("prefers a re-attributed draft to a load that still runs", async () => {
    const { result } = await openDraft();
    const answer = holdNextLoad();
    act(() => result.current.reload());

    act(() => result.current.applyDraft(createDraft({ revision: 2 })));
    await answer(createDraft({ draftId: "outdated" }));

    expect(result.current).toMatchObject({
      draft: { draftId: "draft-1", revision: 2 },
      isLoading: false,
    });
  });

  it("ignores the failure of a load that another one has replaced", async () => {
    let failLate: (err: Error) => void = () => {};
    client.getDraft.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failLate = reject;
        }),
    );
    const { result } = await openDraft();
    act(() => result.current.reload());
    await act(async () => {});

    await act(async () => failLate(new Error("Too late.")));

    expect(result.current).toMatchObject({
      draft: createDraft(),
      errorMessage: null,
      isLoading: false,
    });
  });

  it("stops loading when the step is closed", async () => {
    holdNextLoad();
    const { unmount } = await openDraft();

    unmount();

    expect(client.getDraft.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
