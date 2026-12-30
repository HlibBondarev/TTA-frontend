import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectWorkspace } from "../components/ProjectWorkspace";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import { formatMatchSchedule } from "../../tournaments/utils/tournamentHelpers";
import { StudioEngineError } from "../services/studioEngineError";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  createAnalyzedProject,
  createDraft,
  createStartingPresences,
} from "./fixtures/draftFixtures";
import {
  createReviewDraft,
  getInspector,
  getRows,
  GOAL,
  REVIEW_EVENTS,
  selectRow,
} from "./fixtures/finalReview";
import {
  getVideo,
  installMediaElement,
  scrubTo,
  startPlaying,
} from "./fixtures/mediaElement";
import {
  createAnalysisState,
  createClip,
  createEngineClientMock,
  createProject,
  createProtocol,
  createStitchedState,
  createStitchState,
  getLineupId,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  chooseFiles,
  clickButton,
  clickButtonAndSettle,
  clickCaps,
  clickText,
} from "./fixtures/studioInteractions";

const CAPTAIN_LABEL = "Home captain (optional)";
const HOME_CAPTAIN = getLineupId("home", 4);

let client: EngineClientMock;
const onBack = vi.fn();
const onOpenMyMatches = vi.fn();
const onUnsavedWorkChange = vi.fn();

const renderWorkspace = async (project: StudioProject = createProject()) => {
  client = createEngineClientMock(project);
  const view = render(
    <StudioConfirmProvider>
      <ProjectWorkspace
        client={client}
        projectId={PROJECT_ID}
        onBack={onBack}
        onOpenMyMatches={onOpenMyMatches}
        onUnsavedWorkChange={onUnsavedWorkChange}
      />
    </StudioConfirmProvider>,
  );
  await screen.findByRole("heading", { name: "Lions vs Sharks" });
  // The heading may be found before React has run the effects of the opened project.
  await waitFor(() =>
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false),
  );
  return view;
};

const getSaveButton = () =>
  screen.getByRole("button", { name: "Save Project" });

beforeEach(() => {
  localStorage.clear();
  client = createEngineClientMock();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ProjectWorkspace", () => {
  it("opens a project on its first step", async () => {
    await renderWorkspace();

    expect(client.getProject).toHaveBeenCalledWith(
      PROJECT_ID,
      expect.anything(),
    );
    // The schedule is shown in the time zone of the computer.
    const { scheduledAt } = createProject().studioSnapshot.match;
    expect(
      screen.getByText(
        `Sample Cup · Match #17 · ${formatMatchSchedule(scheduledAt)} · Dual-Team`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Period Clips" }),
    ).toBeInTheDocument();
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    expect(getSaveButton()).toBeDisabled();
  });

  it("explains a project that cannot be loaded", async () => {
    client.getProject.mockRejectedValueOnce(new Error("Project not found."));
    render(
      <StudioConfirmProvider>
        <ProjectWorkspace
          client={client}
          projectId={PROJECT_ID}
          onBack={onBack}
          onOpenMyMatches={onOpenMyMatches}
          onUnsavedWorkChange={onUnsavedWorkChange}
        />
      </StudioConfirmProvider>,
    );
    expect(screen.getByText("Loading project...")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Project not found.",
    );

    clickButton(/Back to Projects/);
    expect(onBack).toHaveBeenCalledTimes(1);
    await clickButtonAndSettle("Retry");

    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
  });

  it("tracks and saves changes", async () => {
    await renderWorkspace();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);

    changeField(CAPTAIN_LABEL, HOME_CAPTAIN);
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(true);
    await clickButtonAndSettle("Save Project");

    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      homeCaptainLineupId: HOME_CAPTAIN,
    });
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);
  });

  it("explains why the changes were not saved", async () => {
    await renderWorkspace();
    client.updateProject.mockRejectedValue(new Error("Invalid captain."));
    changeField(CAPTAIN_LABEL, HOME_CAPTAIN);

    await clickButtonAndSettle("Save Project");

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid captain.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("does not save a clip without a path", async () => {
    await renderWorkspace();

    changeField("Path of period 1, part 1", "");

    expect(
      screen.getByText(/Enter a path for every clip/),
    ).toBeInTheDocument();
    expect(getSaveButton()).toBeDisabled();
  });

  it("adds the scanned protocol to the unsaved changes", async () => {
    await renderWorkspace();
    chooseFiles("Protocol image file", [
      new File(["scan"], "protocol.png", { type: "image/png" }),
    ]);

    await clickButtonAndSettle("Scan Paper Protocol");
    await screen.findByText("Score summary (РЕЗУЛЬТАТ)");

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByText("1 clip(s) · protocol verified"),
    ).toBeInTheDocument();
  });

  it("saves that the protocol was cleared", async () => {
    await renderWorkspace(createProject({ protocol: createProtocol() }));

    clickButton("Clear Protocol");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Clear Protocol",
      }),
    );
    await clickButtonAndSettle("Save Project");

    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      protocol: null,
    });
  });

  it("counts a running scan as unsaved work", async () => {
    await renderWorkspace();
    client.parseProtocol.mockImplementation(() => new Promise(() => {}));
    chooseFiles("Protocol image file", [
      new File(["scan"], "protocol.png", { type: "image/png" }),
    ]);

    clickButton("Scan Paper Protocol");

    await waitFor(() =>
      expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(true),
    );
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
  });

  it("keeps unfinished input while another step is shown", async () => {
    await renderWorkspace(createProject({ periodClips: [] }));
    changeField("Match Folder Path (optional)", "D:/Matches");

    clickButton(/^2\. Stitch/);
    expect(
      screen.getByRole("region", { name: "Dual-Team Analysis" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Period Clips" }),
    ).not.toBeInTheDocument();
    clickButton(/^3\. Substitutions/);
    expect(screen.getByText(/needs the review video/)).toBeInTheDocument();
    clickButton(/^4\. Final Review/);
    expect(
      screen.getByRole("region", { name: "Final Review & Publish" }),
    ).toBeInTheDocument();
    clickButton(/^1\. Match/);

    expect(screen.getByLabelText("Match Folder Path (optional)")).toHaveValue(
      "D:/Matches",
    );
  });

  it("locks the clips while they are being stitched", async () => {
    await renderWorkspace();
    client.startStitch.mockResolvedValue(
      createProject({
        stitchState: createStitchState({ status: "queued" }),
      }),
    );

    clickButton(/^2\. Stitch/);
    await clickButtonAndSettle("Start Stitch");
    clickButton(/^1\. Match/);

    expect(screen.getByLabelText("Path of period 1, part 1")).toBeDisabled();
    expect(screen.getByText("Stitching 0%")).toBeInTheDocument();
  });

  it("shows that the project could not be updated and tries again", async () => {
    await renderWorkspace();
    vi.useFakeTimers();
    client.startStitch.mockResolvedValue(
      createProject({
        stitchState: createStitchState({ status: "processing" }),
      }),
    );
    clickButton(/^2\. Stitch/);
    await clickButtonAndSettle("Start Stitch");
    client.getProject.mockRejectedValueOnce(new Error("Cannot reach it."));

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach it.");
    expect(screen.getByText("Stitching 0%")).toBeInTheDocument();
    await clickButtonAndSettle("Retry");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("starts and cancels an analysis of the stitched video", async () => {
    const stitched = { stitchState: createStitchedState() };
    await renderWorkspace(createProject(stitched));
    client.startAnalysis.mockResolvedValue(
      createProject({
        ...stitched,
        analysisState: createAnalysisState({ status: "queued" }),
      }),
    );
    client.getProject.mockResolvedValue(
      createProject({
        ...stitched,
        analysisState: createAnalysisState({ status: "cancelled" }),
      }),
    );
    clickButton(/^2\. Stitch/);

    await clickButtonAndSettle("Start Analysis");
    expect(screen.getByText("Analyzing 0%")).toBeInTheDocument();
    await clickButtonAndSettle("Cancel Analysis");

    expect(client.startAnalysis).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      expect.objectContaining({ skipPass2: false }),
    );
    expect(client.cancelAnalysis).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
    expect(screen.getByRole("button", { name: "Start Analysis" })).toBeEnabled();
    expect(
      screen.getByText("Stitch: Completed · Analysis: Cancelled"),
    ).toBeInTheDocument();
  });

  it("shows clips of a period in playing order", async () => {
    await renderWorkspace(
      createProject({ periodClips: [createClip(1, 1), createClip(1, 0)] }),
    );

    const paths = screen
      .getAllByRole<HTMLInputElement>("textbox", { name: /^Path of/ })
      .map(({ value }) => value);

    expect(paths).toEqual([
      String.raw`D:\Matches\P1-1.MOV`,
      String.raw`D:\Matches\P1-2.MOV`,
    ]);
  });

  it("reports no unsaved work after it is closed", async () => {
    const { unmount } = await renderWorkspace();
    changeField(CAPTAIN_LABEL, HOME_CAPTAIN);

    act(() => unmount());

    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);
  });
});

const REATTRIBUTE = "Re-attribute TTAs from Active Lineups";

describe("ProjectWorkspace: final review", () => {
  const project = createAnalyzedProject({
    presences: createStartingPresences("home"),
  });
  const TEMPERATURE = "Temperature (°C)";

  /** Opens the fourth step of an analyzed project. */
  const openReview = async () => {
    installMediaElement();
    const view = await renderWorkspace(project);
    client.getDraft.mockResolvedValue(createReviewDraft());
    await act(async () => clickText(/^4\. Final Review/));
    return view;
  };

  it("shares one draft with the substitutions", async () => {
    await openReview();
    expect(getRows()).toHaveLength(REVIEW_EVENTS.length);

    await act(async () => clickButton("Substitutions"));
    await act(async () => clickText("Edit in Step 3"));

    expect(screen.getByText(REATTRIBUTE)).toBeInTheDocument();
    expect(client.getDraft).toHaveBeenCalledTimes(1);
  });

  it("counts edits as unsaved work until they are taken back", async () => {
    await openReview();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);

    changeField(TEMPERATURE, "25");
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(true);
    // The engine has everything that belongs to the project.
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    changeField(TEMPERATURE, "");

    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);
  });

  it("asks before a new analysis replaces the reviewed draft", async () => {
    const { unmount } = await openReview();
    clickText(/^2\. Stitch/);
    await act(async () => clickText("Start Analysis"));
    // Without edits, there is nothing to lose.
    expect(client.startAnalysis).toHaveBeenCalledTimes(1);
    clickText(/^4\. Final Review/);
    changeField(TEMPERATURE, "25");

    clickText(/^2\. Stitch/);
    clickText("Start Analysis");
    expect(
      screen.getByRole("dialog", { name: "Discard Review Edits" }),
    ).toBeInTheDocument();
    clickText("Cancel", screen.getByRole("dialog"));
    expect(client.startAnalysis).toHaveBeenCalledTimes(1);
    unmount();

    // After a reload, the edits are still stored, although no step has loaded the draft yet.
    await renderWorkspace(project);
    clickText(/^2\. Stitch/);
    clickText("Start Analysis");
    expect(client.getDraft).not.toHaveBeenCalled();
    expect(client.startAnalysis).not.toHaveBeenCalled();
    await act(async () => clickText("Discard and Analyze"));

    expect(client.startAnalysis).toHaveBeenCalledTimes(1);
  });

  it("starts again with the draft of a re-attribution", async () => {
    await openReview();
    selectRow(/ Goal Lions/);
    clickText("Player6", getInspector());
    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
    await act(async () => clickText(/^3\. Substitutions/));
    client.reattribute.mockResolvedValue(
      createReviewDraft({
        revision: 2,
        events: [{ ...GOAL, resolvedCapNumber: 2, needsReview: false }],
      }),
    );

    clickText(REATTRIBUTE);
    expect(client.reattribute).not.toHaveBeenCalled();
    await act(async () => clickText("Discard and Re-attribute"));
    await act(async () => clickText("Continue to Final Review"));

    expect(getRows()).toEqual(["P1 1:40.0 2 Goal Lions No Player"]);
    expect(screen.getByText(/so they were discarded/)).toBeInTheDocument();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(false);
    expect(client.getDraft).toHaveBeenCalledTimes(1);
  });
});

describe("ProjectWorkspace: substitutions", () => {
  const analyzed = createAnalyzedProject({
    presences: createStartingPresences("home"),
  });

  /** Opens the third step of an analyzed project and replaces cap 4 by cap 8. */
  const openSubstitutions = async () => {
    installMediaElement();
    await renderWorkspace(analyzed);
    client.getDraft.mockResolvedValue(createDraft());
    await act(async () => clickText(/^3\. Substitutions/));
    scrubTo(200);
    clickCaps(4, 8);
  };

  it("loads the draft and the video only when the step is opened", async () => {
    installMediaElement();
    await renderWorkspace(analyzed);
    client.getDraft.mockResolvedValue(createDraft());
    expect(client.getDraft).not.toHaveBeenCalled();
    expect(client.createMediaToken).not.toHaveBeenCalled();

    await act(async () => clickText(/^3\. Substitutions/));

    expect(client.getDraft).toHaveBeenCalledTimes(1);
    expect(client.createMediaToken).toHaveBeenCalledTimes(1);
  });

  it("saves the entered players together with the project", async () => {
    await openSubstitutions();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(true);

    await act(async () => clickText("Save Project"));

    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      presences: expect.arrayContaining([
        expect.objectContaining({
          matchLineupId: getLineupId("home", 8),
          timeInVideoSec: 200,
          timeOutVideoSec: 580,
        }),
      ]),
    });
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
  });

  it("saves the players with a re-attribution and keeps other changes", async () => {
    await openSubstitutions();
    clickText(/^1\. Match/);
    changeField("Path of period 1, part 1", "D:/New.MOV");
    clickText(/^3\. Substitutions/);
    client.reattribute.mockImplementation((_projectId, { presences = [] }) => {
      client.getProject.mockResolvedValue({ ...analyzed, presences });
      return Promise.resolve(createDraft({ revision: 2 }));
    });

    await act(async () => clickText(REATTRIBUTE));

    expect(screen.getByText(/^Revision 1 → 2/)).toBeInTheDocument();
    expect(
      screen.getByLabelText("Lions #4 → #8"),
    ).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await act(async () => clickText("Save Project"));
    expect(client.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, {
      periodClips: [expect.objectContaining({ localPath: "D:/New.MOV" })],
    });
  });

  it("keeps the players when a re-attribution is refused", async () => {
    await openSubstitutions();
    client.reattribute.mockRejectedValue(
      new StudioEngineError("The project is being analyzed.", "conflict", 409),
    );

    await act(async () => clickText(REATTRIBUTE));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The project is being analyzed.",
    );
    expect(client.reattribute).toHaveBeenCalledTimes(1);
    expect(
      screen.getByLabelText("Lions #4 → #8"),
    ).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("stays unsaved when players were taken back before a re-attribution got lost", async () => {
    await openSubstitutions();
    let loseAnswer: (err: Error) => void = () => {};
    client.reattribute.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          loseAnswer = reject;
        }),
    );
    client.getProject.mockRejectedValue(
      new StudioEngineError("Cannot reach the engine.", "network"),
    );
    await act(async () => clickText(REATTRIBUTE));
    clickText("Undo Last Change");
    expect(screen.queryByLabelText("Lions #4 → #8")).not.toBeInTheDocument();

    await act(async () =>
      loseAnswer(new StudioEngineError("No answer.", "timeout")),
    );

    // The engine may have saved the substitution before its answer got lost.
    expect(screen.getByText("Cannot reach the engine.")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByText("Save Project")).toBeEnabled();
    expect(onUnsavedWorkChange).toHaveBeenLastCalledWith(true);
    expect(client.reattribute).toHaveBeenCalledTimes(1);
  });

  it("keeps the position of the video while another step is shown", async () => {
    await openSubstitutions();
    const video = getVideo();
    await startPlaying();

    await act(async () => clickText("Continue to Final Review"));
    const review = screen.getByRole("region", {
      name: "Final Review & Publish",
    });
    expect(video.paused).toBe(true);
    fireEvent.keyDown(document.body, { key: " " });
    expect(video.paused).toBe(true);
    expect(
      within(review).getByLabelText<HTMLVideoElement>("Review video").paused,
    ).toBe(false);
    await act(async () => clickText(/^3\. Substitutions/));

    expect(video.currentTime).toBe(200);
  });
});
