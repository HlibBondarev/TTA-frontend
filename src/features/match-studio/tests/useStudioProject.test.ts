import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useStudioProject,
  type StudioProjectAction,
  type UseStudioProjectResult,
} from "../hooks/useStudioProject";
import { StudioEngineError } from "../services/studioEngineError";
import type { StudioProject } from "../types/studioEngineTypes";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import { createDraft, createStartingPresences } from "./fixtures/draftFixtures";
import {
  createAnalysisState,
  createClip,
  createEngineClientMock,
  createProject,
  createStitchedState,
  createStitchState,
  getLineupId,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const POLL_INTERVAL_MS = 2000;
const HOME_CAPTAIN = getLineupId("home", 4);
const GUEST_CAPTAIN = getLineupId("guest", 4);

let client: EngineClientMock;

const createStitching = (progressPercent: number): StudioProject =>
  createProject({
    stitchState: createStitchState({ status: "processing", progressPercent }),
  });

const ANALYZING = createProject({
  stitchState: createStitchedState(),
  analysisState: createAnalysisState({ status: "queued" }),
});
const NO_ANSWER = new StudioEngineError("No answer.", "timeout");
const NO_CONNECTION = new StudioEngineError("Cannot reach it.", "network");

type JobAction = Exclude<StudioProjectAction, "save" | "reattribute">;

const runJobAction = (
  studio: UseStudioProjectResult,
  action: JobAction,
): Promise<void> =>
  action === "startAnalysis"
    ? studio.startAnalysis({
        skipPass2: false,
        homeCapColorHint: null,
        period1HomeDefendedSide: null,
      })
    : studio[action]();

const passTime = (milliseconds = 0) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds));

const openProject = async (project = createProject()) => {
  client.getProject.mockResolvedValue(project);
  const view = renderHook(() => useStudioProject(client, PROJECT_ID));
  await passTime();
  return view;
};

/** Keeps the next request of the given mock open; the result ends it. */
const holdNext = <T>(mock: {
  mockImplementationOnce: (implementation: () => Promise<T>) => unknown;
}) => {
  const answers: ((value: T) => void)[] = [];
  mock.mockImplementationOnce(
    () => new Promise<T>((resolve) => answers.push(resolve)),
  );
  return (value: T) => act(async () => answers[0](value));
};

/** Keeps the next request of the given mock open; the error ends it. */
const holdNextFailure = (mock: {
  mockImplementationOnce: (implementation: () => Promise<never>) => unknown;
}) => {
  const failures: ((err: Error) => void)[] = [];
  mock.mockImplementationOnce(
    () => new Promise((_resolve, reject) => failures.push(reject)),
  );
  return (err: Error) => act(async () => failures[0](err));
};

beforeEach(() => {
  vi.useFakeTimers();
  client = createEngineClientMock();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useStudioProject: reading", () => {
  it("loads the project once while no job runs", async () => {
    const { result } = await openProject();

    expect(result.current).toMatchObject({
      project: createProject(),
      isDirty: false,
      syncError: null,
      pendingAction: null,
      failure: null,
    });
    await passTime(POLL_INTERVAL_MS * 5);
    expect(client.getProject).toHaveBeenCalledTimes(1);
  });

  it("explains a failed load and tries again on request", async () => {
    client.getProject.mockRejectedValueOnce(new Error("Project not found."));
    const { result } = renderHook(() => useStudioProject(client, PROJECT_ID));
    await passTime();
    expect(result.current).toMatchObject({
      project: null,
      syncError: "Project not found.",
    });

    act(() => result.current.reload());
    await passTime();

    expect(result.current.project).toEqual(createProject());
    expect(result.current.syncError).toBeNull();
  });
});

describe("useStudioProject: editing", () => {
  it("shows edits at once and tracks them until they are taken back", async () => {
    const { result } = await openProject();

    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));
    expect(result.current.project?.homeCaptainLineupId).toBe(HOME_CAPTAIN);
    expect(result.current.isDirty).toBe(true);

    act(() => result.current.edit({ homeCaptainLineupId: null }));
    expect(result.current.isDirty).toBe(false);
  });

  it("saves only the changed fields", async () => {
    const { result } = await openProject();
    act(() =>
      result.current.edit({
        homeCaptainLineupId: HOME_CAPTAIN,
        periodClips: createProject().periodClips,
      }),
    );

    await act(() => result.current.save());

    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      homeCaptainLineupId: HOME_CAPTAIN,
    });
    expect(result.current.isDirty).toBe(false);
    expect(result.current.project?.homeCaptainLineupId).toBe(HOME_CAPTAIN);
  });

  it("keeps what is edited while a save is running", async () => {
    const { result } = await openProject();
    const answer = holdNext(client.updateProject);
    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));
    act(() => void result.current.save());
    expect(result.current.pendingAction).toBe("save");

    act(() => result.current.edit({ guestCaptainLineupId: GUEST_CAPTAIN }));
    await answer(createProject({ homeCaptainLineupId: HOME_CAPTAIN }));

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.isDirty).toBe(true);
    expect(result.current.project).toMatchObject({
      homeCaptainLineupId: HOME_CAPTAIN,
      guestCaptainLineupId: GUEST_CAPTAIN,
    });
  });

  it("stays unsaved while a save may still store a value that was taken back", async () => {
    const { result } = await openProject();
    const answer = holdNext(client.updateProject);
    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));
    act(() => void result.current.save());

    act(() => result.current.edit({ homeCaptainLineupId: null }));
    expect(result.current.project?.homeCaptainLineupId).toBeNull();
    expect(result.current.isDirty).toBe(true);
    await answer(createProject({ homeCaptainLineupId: HOME_CAPTAIN }));

    expect(result.current).toMatchObject({
      pendingAction: null,
      isDirty: true,
      project: { homeCaptainLineupId: null },
    });
  });

  it("ignores a read that started while the save was running", async () => {
    const { result } = await openProject();
    const answerSave = holdNext(client.updateProject);
    const answerRead = holdNext(client.getProject);
    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));
    act(() => void result.current.save());
    act(() => result.current.reload());
    expect(client.getProject).toHaveBeenCalledTimes(2);

    await answerSave(createProject({ homeCaptainLineupId: HOME_CAPTAIN }));
    await answerRead(createProject());

    expect(result.current.project?.homeCaptainLineupId).toBe(HOME_CAPTAIN);
    expect(result.current.isDirty).toBe(false);
  });

  it("finds out what a save without an answer has stored", async () => {
    const { result } = await openProject();
    client.updateProject.mockRejectedValueOnce(NO_ANSWER);
    client.getProject.mockResolvedValue(
      createProject({ homeCaptainLineupId: HOME_CAPTAIN }),
    );
    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));

    await act(() => result.current.save());
    await passTime();
    expect(result.current.isDirty).toBe(false);

    act(() => result.current.edit({ homeCaptainLineupId: null }));
    expect(result.current.isDirty).toBe(true);
  });

  it("keeps the edits when a save fails", async () => {
    const { result } = await openProject();
    client.updateProject.mockRejectedValueOnce(
      new StudioEngineError("Invalid path.", "validation", 422),
    );
    act(() => result.current.edit({ periodClips: [createClip(1, 1)] }));

    await act(() => result.current.save());

    expect(result.current).toMatchObject({
      isDirty: true,
      failure: { action: "save", message: "Invalid path." },
    });
    expect(client.getProject).toHaveBeenCalledTimes(1);
  });
});

describe("useStudioProject: polling", () => {
  it("polls every 2 seconds until the stitch ends", async () => {
    const { result } = await openProject(createStitching(10));
    expect(client.getProject).toHaveBeenCalledTimes(1);

    client.getProject.mockResolvedValue(createStitching(60));
    await passTime(POLL_INTERVAL_MS - 1);
    expect(client.getProject).toHaveBeenCalledTimes(1);
    await passTime(1);
    expect(result.current.project?.stitchState.progressPercent).toBe(60);

    client.getProject.mockResolvedValue(
      createProject({ stitchState: createStitchedState() }),
    );
    await passTime(POLL_INTERVAL_MS);
    expect(result.current.project?.stitchState.status).toBe("completed");

    await passTime(POLL_INTERVAL_MS * 5);
    expect(client.getProject).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("polls a queued analysis as well", async () => {
    await openProject(
      createProject({ analysisState: createAnalysisState({ status: "queued" }) }),
    );

    await passTime(POLL_INTERVAL_MS);

    expect(client.getProject).toHaveBeenCalledTimes(2);
  });

  it("waits for a slow answer before the next poll", async () => {
    await openProject(createStitching(10));
    const answer = holdNext(client.getProject);

    await passTime(POLL_INTERVAL_MS * 4);
    expect(client.getProject).toHaveBeenCalledTimes(2);

    await answer(createStitching(20));
    await passTime(POLL_INTERVAL_MS);
    expect(client.getProject).toHaveBeenCalledTimes(3);
  });

  it("never overwrites unsaved edits", async () => {
    const { result } = await openProject(createStitching(10));
    act(() => result.current.edit({ homeCaptainLineupId: HOME_CAPTAIN }));

    client.getProject.mockResolvedValue(createStitching(60));
    await passTime(POLL_INTERVAL_MS);

    expect(result.current.project?.stitchState.progressPercent).toBe(60);
    expect(result.current.project?.homeCaptainLineupId).toBe(HOME_CAPTAIN);
    expect(result.current.isDirty).toBe(true);
  });

  it("goes on after a failed poll", async () => {
    const { result } = await openProject(createStitching(10));

    client.getProject.mockRejectedValueOnce(new Error("Engine is restarting."));
    await passTime(POLL_INTERVAL_MS);
    expect(result.current).toMatchObject({
      syncError: "Engine is restarting.",
      project: createStitching(10),
    });

    await passTime(POLL_INTERVAL_MS);
    expect(result.current.syncError).toBeNull();
  });

  it("stops when the project is closed", async () => {
    const { unmount } = await openProject(createStitching(10));
    holdNext(client.getProject);
    await passTime(POLL_INTERVAL_MS);

    unmount();
    await passTime(POLL_INTERVAL_MS * 3);

    expect(client.getProject).toHaveBeenCalledTimes(2);
    expect(client.getProject.mock.calls[1][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useStudioProject: jobs", () => {
  it("starts a stitch and follows it", async () => {
    const { result } = await openProject();
    client.startStitch.mockResolvedValue(createStitching(0));
    client.getProject.mockResolvedValue(createStitching(30));

    await act(() => result.current.startStitch());
    expect(client.startStitch).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
    expect(result.current.project?.stitchState.status).toBe("processing");

    await passTime(POLL_INTERVAL_MS);
    expect(result.current.project?.stitchState.progressPercent).toBe(30);
  });

  it("starts an analysis with the chosen options", async () => {
    const { result } = await openProject();
    const request = {
      skipPass2: true,
      homeCapColorHint: null,
      period1HomeDefendedSide: "left",
    } as const;

    await act(() => result.current.startAnalysis(request));

    expect(client.startAnalysis).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      request,
    );
  });

  it.each(["cancelStitch", "cancelAnalysis"] as const)(
    "shows the state of the project after %s",
    async (action) => {
      const { result } = await openProject(createStitching(10));
      const cancelled = createProject({
        stitchState: createStitchState({ status: "cancelled" }),
      });
      client.getProject.mockResolvedValue(cancelled);

      await act(() => result.current[action]());

      expect(client[action]).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
      expect(result.current.project).toEqual(cancelled);
    },
  );

  it("ignores a poll that started before the job was cancelled", async () => {
    const { result } = await openProject(createStitching(10));
    const answerPoll = holdNext(client.getProject);
    await passTime(POLL_INTERVAL_MS);
    const cancelled = createProject({
      stitchState: createStitchState({ status: "cancelled" }),
    });
    client.getProject.mockResolvedValue(cancelled);

    await act(() => result.current.cancelStitch());
    await answerPoll(createStitching(50));

    expect(result.current.project).toEqual(cancelled);
  });

  it("ignores the failure of a poll that an action has made outdated", async () => {
    const { result } = await openProject(createStitching(10));
    const failPoll = holdNextFailure(client.getProject);
    await passTime(POLL_INTERVAL_MS);

    await act(() => result.current.cancelStitch());
    await failPoll(new Error("Too late."));

    expect(result.current.syncError).toBeNull();
  });

  it("reads the project again when it is in another state than shown", async () => {
    const { result } = await openProject(createStitching(90));
    client.cancelStitch.mockRejectedValueOnce(
      new StudioEngineError("The stitch has already ended.", "conflict", 409),
    );
    const finished = createProject({ stitchState: createStitchedState() });
    client.getProject.mockResolvedValue(finished);

    await act(() => result.current.cancelStitch());
    await passTime();

    expect(result.current).toMatchObject({
      project: finished,
      failure: {
        action: "cancelStitch",
        message: "The stitch has already ended.",
      },
    });
  });

  it.each<[JobAction, Error, StudioProject]>([
    ["startStitch", NO_ANSWER, createStitching(0)],
    ["startStitch", NO_CONNECTION, createStitching(0)],
    ["startAnalysis", NO_ANSWER, ANALYZING],
    ["startAnalysis", NO_CONNECTION, ANALYZING],
    ["startAnalysis", new StudioEngineError("Failed.", "server", 500), ANALYZING],
    ["startAnalysis", new Error("Unexpected."), ANALYZING],
  ])(
    "follows the job that %s has started although it failed with %s",
    async (action, error, started) => {
      const { result } = await openProject();
      client[action].mockRejectedValueOnce(error);
      client.getProject.mockResolvedValue(started);

      await act(() => runJobAction(result.current, action));
      await passTime();
      expect(result.current).toMatchObject({
        project: started,
        syncError: null,
        failure: { action, message: error.message },
      });

      await passTime(POLL_INTERVAL_MS);
      expect(client.getProject).toHaveBeenCalledTimes(3);
      expect(client[action]).toHaveBeenCalledTimes(1);
    },
  );

  it.each<[JobAction, StudioProject]>([
    ["startStitch", createStitching(0)],
    ["startAnalysis", ANALYZING],
  ])(
    "offers a retry until the outcome of %s is known, but never repeats it",
    async (action, started) => {
      const { result } = await openProject();
      client[action].mockRejectedValueOnce(NO_ANSWER);
      client.getProject.mockRejectedValueOnce(NO_CONNECTION);

      await act(() => runJobAction(result.current, action));
      await passTime(POLL_INTERVAL_MS * 5);
      expect(result.current).toMatchObject({
        isDirty: true,
        syncError: "Cannot reach it.",
        failure: { action },
      });

      client.getProject.mockResolvedValue(started);
      act(() => result.current.reload());
      await passTime();

      expect(result.current).toMatchObject({
        project: started,
        isDirty: false,
        syncError: null,
      });
      expect(client[action]).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["cancelStitch", "cancelAnalysis"] as const)(
    "reads the project again when %s gets no answer",
    async (action) => {
      const { result } = await openProject(createStitching(10));
      client[action].mockRejectedValueOnce(NO_ANSWER);
      const cancelled = createProject({
        stitchState: createStitchState({ status: "cancelled" }),
      });
      client.getProject.mockResolvedValue(cancelled);

      await act(() => result.current[action]());
      await passTime();

      expect(result.current.project).toEqual(cancelled);
    },
  );

  it("still finds out the outcome of a start when a refused action interrupts it", async () => {
    const { result } = await openProject();
    const refusal = new StudioEngineError("Not available.", "unavailable", 503);
    client.startAnalysis.mockRejectedValueOnce(NO_ANSWER);
    client.startStitch.mockRejectedValue(refusal);
    const answerInterruptedRead = holdNext(client.getProject);
    await act(() => runJobAction(result.current, "startAnalysis"));
    expect(client.getProject).toHaveBeenCalledTimes(2);

    const answerNewRead = holdNext(client.getProject);
    await act(() => runJobAction(result.current, "startStitch"));
    expect(client.getProject).toHaveBeenCalledTimes(3);
    await answerInterruptedRead(createProject());
    await answerNewRead(ANALYZING);

    expect(result.current).toMatchObject({
      project: ANALYZING,
      syncError: null,
      failure: { action: "startStitch", message: "Not available." },
    });
    expect(client.startAnalysis).toHaveBeenCalledTimes(1);

    // The outcome is known now, so another refusal needs no further read.
    await act(() => runJobAction(result.current, "startStitch"));
    expect(client.getProject).toHaveBeenCalledTimes(3);
  });

  it("ignores a slow read that a later poll has overtaken", async () => {
    const { result } = await openProject(createStitching(10));
    client.cancelStitch.mockRejectedValueOnce(NO_ANSWER);
    const answerSlowRead = holdNext(client.getProject);
    await act(() => result.current.cancelStitch());
    const completed = createProject({ stitchState: createStitchedState() });
    client.getProject.mockResolvedValue(completed);
    await passTime(POLL_INTERVAL_MS);
    expect(client.getProject).toHaveBeenCalledTimes(3);
    expect(result.current.project).toEqual(completed);

    await answerSlowRead(createStitching(20));

    expect(result.current).toMatchObject({ project: completed, syncError: null });
    expect(client.cancelStitch).toHaveBeenCalledTimes(1);
  });

  it("does not read the project again after a clear refusal", async () => {
    const { result } = await openProject();
    client.startAnalysis.mockRejectedValueOnce(
      new StudioEngineError("No Gemini key.", "unavailable", 503),
    );

    await act(() => runJobAction(result.current, "startAnalysis"));
    await passTime();

    expect(result.current.failure?.message).toBe("No Gemini key.");
    expect(result.current.isDirty).toBe(false);
    expect(client.getProject).toHaveBeenCalledTimes(1);
  });

  it("drops the last failure when another action starts", async () => {
    const { result } = await openProject();
    client.startStitch.mockRejectedValueOnce("unexpected");
    await act(() => result.current.startStitch());
    expect(result.current.failure?.message).toBe(
      "The local engine could not complete the action.",
    );

    await act(() => result.current.startStitch());

    expect(result.current.failure).toBeNull();
  });
});

describe("useStudioProject: open outcome of a value that was taken back", () => {
  type SavingAction = "save" | "reattribute";

  const REQUESTS = {
    save: "updateProject",
    reattribute: "reattribute",
  } as const satisfies Record<SavingAction, keyof EngineClientMock>;
  const CHOSEN: StudioProjectEdits = { homeCaptainLineupId: HOME_CAPTAIN };
  const TAKEN_BACK: StudioProjectEdits = { homeCaptainLineupId: null };

  /**
   * Sends a change and takes it back before the answer gets lost. The project cannot be read
   * either, so nobody knows which value the engine has stored.
   */
  const loseOutcome = async (
    action: SavingAction,
    sent = CHOSEN,
    takenBack = TAKEN_BACK,
  ) => {
    const { result } = await openProject();
    const loseAnswer = holdNextFailure(client[REQUESTS[action]]);
    client.getProject.mockRejectedValue(NO_CONNECTION);
    act(() => result.current.edit(sent));
    act(() => {
      void (action === "save"
        ? result.current.save()
        : result.current.reattribute(true));
    });
    act(() => result.current.edit(takenBack));
    await loseAnswer(NO_ANSWER);
    await passTime();
    return result;
  };

  it.each<[SavingAction, string, StudioProject, boolean]>([
    ["save", "stored", createProject(CHOSEN), true],
    ["save", "not stored", createProject(), false],
    ["reattribute", "stored", createProject(CHOSEN), true],
    ["reattribute", "not stored", createProject(), false],
  ])(
    "stays unsaved after a lost %s until a read shows that it was %s",
    async (action, _case, answer, isDirty) => {
      const result = await loseOutcome(action);
      const isOpen = {
        pendingAction: null,
        isDirty: true,
        syncError: NO_CONNECTION.message,
        failure: { action, message: NO_ANSWER.message },
        project: TAKEN_BACK,
      };
      expect(result.current).toMatchObject(isOpen);
      act(() => result.current.reload());
      await passTime();
      expect(result.current).toMatchObject(isOpen);

      client.getProject.mockResolvedValue(answer);
      act(() => result.current.reload());
      await passTime();

      expect(result.current).toMatchObject({
        isDirty,
        syncError: null,
        project: TAKEN_BACK,
      });
      expect(client[REQUESTS[action]]).toHaveBeenCalledTimes(1);
    },
  );

  it.each<[SavingAction, number]>([
    ["save", 0],
    ["reattribute", 1],
  ])(
    "reads the project after a lost %s when there is nothing to save",
    async (action, reattributions) => {
      const result = await loseOutcome(action);
      client.updateProject.mockClear();
      client.getProject.mockResolvedValue(createProject(CHOSEN));

      await act(() => result.current.save());

      expect(client.updateProject).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({
        isDirty: true,
        failure: null,
        syncError: null,
        project: TAKEN_BACK,
      });

      // The engine had stored the captain, so there is something to save now.
      await act(() => result.current.save());
      expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(
        PROJECT_ID,
        TAKEN_BACK,
      );
      expect(result.current.isDirty).toBe(false);
      expect(client.reattribute).toHaveBeenCalledTimes(reattributions);
    },
  );

  it("stays unsaved when a save cannot read the project either", async () => {
    const result = await loseOutcome("reattribute");

    await act(() => result.current.save());
    await passTime();

    expect(client.updateProject).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({
      isDirty: true,
      failure: { action: "save", message: NO_CONNECTION.message },
    });
  });

  it("re-attributes with the players as shown, not with those that may be stored", async () => {
    const result = await loseOutcome("reattribute");
    client.reattribute.mockResolvedValue(createDraft());
    client.getProject.mockResolvedValue(createProject());

    await act(() => result.current.reattribute(false));

    expect(client.reattribute).toHaveBeenLastCalledWith(PROJECT_ID, {
      ...TAKEN_BACK,
      rescanUnresolvedCrops: false,
    });
    expect(result.current).toMatchObject({ isDirty: false, failure: null });
  });

  it("stays open after a re-attribution that says nothing about the lost change", async () => {
    const { periodClips } = createProject();
    const result = await loseOutcome(
      "save",
      { periodClips: [createClip(1, 1)] },
      { periodClips },
    );
    client.reattribute.mockResolvedValue(createDraft());

    await act(() => result.current.reattribute(false));
    await passTime();

    expect(result.current).toMatchObject({
      isDirty: true,
      failure: null,
      syncError: NO_CONNECTION.message,
    });
  });
});

describe("useStudioProject: re-attribution", () => {
  const presences = createStartingPresences("home", [1, 2]);
  const saved = createProject({ presences, homeCaptainLineupId: HOME_CAPTAIN });
  const nextDraft = createDraft({ revision: 2 });

  const openEditedProject = async () => {
    const view = await openProject();
    act(() =>
      view.result.current.edit({ presences, homeCaptainLineupId: HOME_CAPTAIN }),
    );
    client.reattribute.mockResolvedValue(nextDraft);
    client.getProject.mockResolvedValue(saved);
    return view;
  };

  it.each([false, true])(
    "saves the changed players and returns the new draft (paid rescan: %s)",
    async (rescanUnresolvedCrops) => {
      const { result } = await openEditedProject();

      const draft = await act(() =>
        result.current.reattribute(rescanUnresolvedCrops),
      );

      expect(draft).toBe(nextDraft);
      expect(client.reattribute).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
        presences,
        homeCaptainLineupId: HOME_CAPTAIN,
        rescanUnresolvedCrops,
      });
      expect(result.current).toMatchObject({
        project: saved,
        isDirty: false,
        pendingAction: null,
        failure: null,
      });
    },
  );

  it.each<[string, StudioProjectEdits]>([
    ["only the presences", { presences }],
    ["only a captain who was removed", { homeCaptainLineupId: null }],
    ["no players when none were changed", {}],
  ])("sends %s", async (_case, changes) => {
    const { result } = await openProject(
      createProject({ homeCaptainLineupId: HOME_CAPTAIN }),
    );
    client.reattribute.mockResolvedValue(nextDraft);
    act(() => result.current.edit(changes));

    await act(() => result.current.reattribute(false));

    expect(client.reattribute).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      ...changes,
      rescanUnresolvedCrops: false,
    });
  });

  it("keeps unsaved changes that have nothing to do with the players", async () => {
    const { result } = await openEditedProject();
    const periodClips = [createClip(1, 0), createClip(2, 0)];
    act(() => result.current.edit({ periodClips }));

    await act(() => result.current.reattribute(false));

    expect(result.current.isDirty).toBe(true);
    expect(result.current.project).toMatchObject({ presences, periodClips });
    await act(() => result.current.save());
    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      periodClips,
    });
  });

  it("keeps players that are changed while it runs", async () => {
    const { result } = await openEditedProject();
    const answer = holdNext(client.reattribute);
    act(() => void result.current.reattribute(false));
    expect(result.current).toMatchObject({
      pendingAction: "reattribute",
      isDirty: true,
    });

    const fewer = presences.slice(1);
    act(() => result.current.edit({ presences: fewer }));
    await answer(nextDraft);

    expect(result.current).toMatchObject({
      pendingAction: null,
      isDirty: true,
      project: { presences: fewer, homeCaptainLineupId: HOME_CAPTAIN },
    });
  });

  it("knows that the players are saved even if the project cannot be read", async () => {
    const { result } = await openEditedProject();
    client.getProject.mockRejectedValue(NO_CONNECTION);

    const draft = await act(() => result.current.reattribute(false));
    await passTime();

    expect(draft).toBe(nextDraft);
    expect(result.current).toMatchObject({
      isDirty: false,
      failure: null,
      syncError: NO_CONNECTION.message,
      project: { presences, homeCaptainLineupId: HOME_CAPTAIN },
    });
    expect(client.reattribute).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new StudioEngineError("The project is being analysed.", "conflict", 409)],
    [NO_ANSWER],
    [NO_CONNECTION],
  ])("reads the project after %s, but never repeats the request", async (error) => {
    const { result } = await openEditedProject();
    client.reattribute.mockRejectedValue(error);

    const draft = await act(() => result.current.reattribute(true));
    await passTime(POLL_INTERVAL_MS * 5);

    expect(draft).toBeNull();
    expect(client.reattribute).toHaveBeenCalledTimes(1);
    expect(client.getProject).toHaveBeenCalledTimes(2);
    // The engine has saved the players before its answer got lost.
    expect(result.current).toMatchObject({
      isDirty: false,
      failure: { action: "reattribute", message: error.message },
    });
  });

  it("keeps the players unsaved when the engine refuses them", async () => {
    const { result } = await openEditedProject();
    client.reattribute.mockRejectedValue(
      new StudioEngineError("Unknown player.", "validation", 422),
    );

    await act(() => result.current.reattribute(false));

    expect(client.getProject).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({
      isDirty: true,
      project: { presences },
      failure: { action: "reattribute", message: "Unknown player." },
    });
  });

  it("waits for its turn", async () => {
    const { result } = await openEditedProject();
    const answer = holdNext(client.updateProject);
    act(() => void result.current.save());

    const draft = await act(() => result.current.reattribute(true));

    expect(draft).toBeNull();
    expect(client.reattribute).not.toHaveBeenCalled();
    await answer(saved);
  });
});
