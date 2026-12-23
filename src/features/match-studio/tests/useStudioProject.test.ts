import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStudioProject } from "../hooks/useStudioProject";
import { StudioEngineError } from "../services/studioEngineError";
import type { StudioProject } from "../types/studioEngineTypes";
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
    let failPoll: (err: Error) => void = () => {};
    client.getProject.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failPoll = reject;
        }),
    );
    await passTime(POLL_INTERVAL_MS);

    await act(() => result.current.cancelStitch());
    await act(async () => failPoll(new Error("Too late.")));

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
