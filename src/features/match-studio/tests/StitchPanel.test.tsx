import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StitchPanel, type JobPanelProps } from "../components/StitchPanel";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  createAnalysisState,
  createJobControls,
  createProject,
  createStitchedState,
  createStitchState,
} from "./fixtures/studioFixtures";
import { clickButton } from "./fixtures/studioInteractions";


const renderPanel = (
  project: Partial<StudioProject> = {},
  changes: Partial<JobPanelProps["studio"]> = {},
) => {
  const studio = createJobControls(changes);
  render(<StitchPanel project={createProject(project)} studio={studio} />);
  return studio;
};

const activeStitch = createStitchState({
  status: "processing",
  stage: "encoding_segments",
  progressPercent: 42,
});

describe("StitchPanel", () => {
  it("starts a stitch of the saved clips", () => {
    const studio = renderPanel();

    clickButton("Start Stitch");

    expect(studio.startStitch).toHaveBeenCalledTimes(1);
  });

  it.each<
    [string, Partial<StudioProject>, Partial<JobPanelProps["studio"]>]
  >([
    ["Add at least one clip first.", { periodClips: [] }, {}],
    ["Save the project first.", {}, { isDirty: true }],
    [
      "Wait for the analysis or cancel it first.",
      { analysisState: createAnalysisState({ status: "queued" }) },
      {},
    ],
  ])("explains why it cannot start: %s", (reason, project, studio) => {
    renderPanel(project, studio);

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Stitch" })).toBeDisabled();
  });

  it("waits for another action", () => {
    renderPanel({}, { pendingAction: "save" });

    expect(screen.getByRole("button", { name: "Start Stitch" })).toBeDisabled();
  });

  it("shows the progress and allows to cancel", () => {
    const studio = renderPanel({ stitchState: activeStitch });

    expect(screen.getByText("Processing 42%")).toBeInTheDocument();
    expect(screen.getByText("Encoding segments")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Stitch progress" }),
    ).toHaveAttribute("value", "42");
    clickButton("Cancel Stitch");

    expect(studio.cancelStitch).toHaveBeenCalledTimes(1);
  });

  it("shows that the cancellation takes a moment", () => {
    renderPanel(
      { stitchState: activeStitch },
      { pendingAction: "cancelStitch" },
    );

    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeDisabled();
  });

  it("shows why the stitch or its start failed", () => {
    renderPanel(
      {
        stitchState: createStitchState({
          status: "failed",
          errorMessage: "ffmpeg stopped.",
        }),
      },
      { failure: { action: "startStitch", message: "The clip is missing." } },
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts.map(({ textContent }) => textContent)).toEqual([
      "ffmpeg stopped.",
      "The clip is missing.",
    ]);
  });

  it("leaves failures of the analysis to its own panel", () => {
    renderPanel(
      {},
      { failure: { action: "startAnalysis", message: "No Gemini key." } },
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("describes the finished review video and its segments", () => {
    renderPanel({ stitchState: createStitchedState() });

    expect(
      screen.getByText("1920×1080 · 59.94 fps · 9:05 · h264 · audio"),
    ).toBeInTheDocument();
    const table = screen.getByRole("table", {
      name: "Segments of the review video",
    });
    const cells = within(table)
      .getAllByRole("cell")
      .map(({ textContent }) => textContent);
    expect(cells).toEqual([
      "1",
      "1",
      "1",
      "P1-1.MOV",
      "3840×2160 · 59.94 fps",
      "9:05",
      "0:00 – 9:05",
    ]);
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
  });

  it("asks for a new stitch after the clips have changed", () => {
    renderPanel({ stitchState: createStitchedState({ isStale: true }) });

    expect(screen.getByText("Stale")).toBeInTheDocument();
    expect(
      screen.getByText(/The clips have changed since this review video/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Stitch" })).toBeEnabled();
  });
});
