import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnalysisPanel } from "../components/AnalysisPanel";
import type { JobPanelProps } from "../components/StitchPanel";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import type { StudioProject } from "../types/studioEngineTypes";
import { updateProtocolRow } from "../utils/protocolEditUtils";
import {
  createAnalysisState,
  createJobControls,
  createProject,
  createProtocol,
  createSnapshot,
  createStitchedState,
  createStitchState,
} from "./fixtures/studioFixtures";
import { changeField, clickButton } from "./fixtures/studioInteractions";

const renderPanel = (
  project: Partial<StudioProject> = {},
  changes: Partial<JobPanelProps["studio"]> = {},
  hasReviewEdits = false,
) => {
  const studio = createJobControls(changes);
  const createView = (projectChanges: Partial<StudioProject> = {}) => (
    <StudioConfirmProvider>
      <AnalysisPanel
        project={createProject({
          stitchState: createStitchedState(),
          ...project,
          ...projectChanges,
        })}
        studio={studio}
        hasReviewEdits={hasReviewEdits}
      />
    </StudioConfirmProvider>
  );
  const { rerender } = render(createView());
  return {
    ...studio,
    showProject: (projectChanges: Partial<StudioProject>) =>
      rerender(createView(projectChanges)),
  };
};

const GOAL_SIDE_LABEL = "Goal defended by the home team in period 1";
const activeAnalysis = createAnalysisState({
  status: "processing",
  stage: "pass1_vlm",
  progressPercent: 15,
});

describe("AnalysisPanel", () => {
  it("starts with the default options", () => {
    const studio = renderPanel();

    clickButton("Start Analysis");

    expect(studio.startAnalysis).toHaveBeenCalledExactlyOnceWith({
      skipPass2: false,
      homeCapColorHint: null,
      period1HomeDefendedSide: null,
    });
  });

  it("sends the chosen options", () => {
    const studio = renderPanel();

    changeField(GOAL_SIDE_LABEL, "right");
    changeField("Home cap color", "blue");
    fireEvent.click(screen.getByLabelText(/^Skip pass 2/));
    clickButton("Start Analysis");

    expect(studio.startAnalysis).toHaveBeenCalledExactlyOnceWith({
      skipPass2: true,
      homeCapColorHint: "blue",
      period1HomeDefendedSide: "right",
    });
  });

  it("takes the chosen options back", () => {
    const studio = renderPanel();

    changeField(GOAL_SIDE_LABEL, "left");
    changeField(GOAL_SIDE_LABEL, "");
    changeField("Home cap color", "white");
    changeField("Home cap color", "");
    clickButton("Start Analysis");

    expect(studio.startAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({
        period1HomeDefendedSide: null,
        homeCapColorHint: null,
      }),
    );
  });

  it("drops an earlier color choice once there is a protocol", () => {
    const studio = renderPanel();
    changeField("Home cap color", "blue");

    studio.showProject({ protocol: createProtocol() });
    clickButton("Start Analysis");

    expect(studio.startAnalysis).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ homeCapColorHint: null }),
    );
  });

  it("takes the cap colors from the protocol when there is one", () => {
    renderPanel({ protocol: createProtocol() });

    expect(screen.queryByLabelText("Home cap color")).not.toBeInTheDocument();
    expect(screen.queryByText(/unresolved error/)).not.toBeInTheDocument();
  });

  it("warns about protocol errors but does not block", () => {
    const protocol = updateProtocolRow(createProtocol(), createSnapshot(), 0, {
      clock: null,
    });
    renderPanel({ protocol });

    expect(
      screen.getByText(/The protocol still has 1 unresolved error\(s\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Start Analysis" }),
    ).toBeEnabled();
  });

  it("warns when the review video is older than the clips", () => {
    renderPanel({ stitchState: createStitchedState({ isStale: true }) });

    expect(
      screen.getByText(/The review video is older than the clips/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Start Analysis" }),
    ).toBeEnabled();
  });

  it.each<
    [string, Partial<StudioProject>, Partial<JobPanelProps["studio"]>]
  >([
    [
      "Stitch the review video first.",
      { stitchState: createStitchState() },
      {},
    ],
    [
      "Wait for the stitch or cancel it first.",
      { stitchState: createStitchedState({ status: "processing" }) },
      {},
    ],
    ["Save the project first.", {}, { isDirty: true }],
  ])("explains why it cannot start: %s", (reason, project, studio) => {
    renderPanel(project, studio);

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Start Analysis" }),
    ).toBeDisabled();
  });

  it("asks before it replaces the draft of a review with edits", () => {
    const studio = renderPanel({}, {}, true);
    changeField(GOAL_SIDE_LABEL, "right");

    clickButton("Start Analysis");
    const dialog = screen.getByRole("dialog", { name: "Discard Review Edits" });
    expect(dialog).toHaveTextContent(
      "They belong to the current draft and are lost as soon as the new analysis is complete.",
    );
    expect(screen.getByText("Start Analysis").closest("[inert]")).not.toBeNull();
    clickButton("Cancel");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(studio.startAnalysis).not.toHaveBeenCalled();

    clickButton("Start Analysis");
    clickButton("Discard and Analyze");

    expect(studio.startAnalysis).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ period1HomeDefendedSide: "right" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the progress and allows to cancel", () => {
    const studio = renderPanel({ analysisState: activeAnalysis });

    expect(screen.getByText("Processing 15%")).toBeInTheDocument();
    expect(screen.getByText("Pass1 vlm")).toBeInTheDocument();
    expect(screen.queryByLabelText(GOAL_SIDE_LABEL)).not.toBeInTheDocument();
    clickButton("Cancel Analysis");

    expect(studio.cancelAnalysis).toHaveBeenCalledTimes(1);
  });

  it("shows that the cancellation takes a moment", () => {
    renderPanel(
      { analysisState: activeAnalysis },
      { pendingAction: "cancelAnalysis" },
    );

    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeDisabled();
  });

  it("shows why the analysis could not start", () => {
    renderPanel(
      {},
      { failure: { action: "startAnalysis", message: "No Gemini key." } },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("No Gemini key.");
  });

  it.each([
    [false, "The analysis draft is ready."],
    [true, "The project has changed since the draft was made."],
  ])("describes the draft (stale: %s)", (isStale, message) => {
    renderPanel({
      analysisState: createAnalysisState({
        status: "completed",
        hasDraft: true,
        isStale,
      }),
    });

    expect(screen.getByText(new RegExp(message))).toBeInTheDocument();
  });
});
