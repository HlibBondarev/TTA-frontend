import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReadinessStep } from "../components/ReadinessStep";
import { StudioStepper } from "../components/StudioStepper";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  createAnalysisState,
  createProject,
  createStitchedState,
} from "./fixtures/studioFixtures";
import { clickButton } from "./fixtures/studioInteractions";

describe("StudioStepper", () => {
  it("lists the four stages with their state and marks the current one", () => {
    render(
      <StudioStepper
        project={createProject()}
        activeStep="processing"
        onSelect={vi.fn()}
      />,
    );

    const steps = within(
      screen.getByRole("navigation", { name: "Project steps" }),
    ).getAllByRole("button");

    expect(steps.map(({ textContent }) => textContent)).toEqual([
      "1. Match, Clips & Protocol1 clip(s) · no protocol",
      "2. Stitch & Dual-Team AnalysisStitch: Not Started · Analysis: Not Started",
      "3. SubstitutionsNeeds an analysis draft",
      "4. Final Review & PublishNeeds an analysis draft",
    ]);
    expect(steps.map((step) => step.getAttribute("aria-current"))).toEqual([
      null,
      "step",
      null,
      null,
    ]);
  });

  it("selects a stage", () => {
    const onSelect = vi.fn();
    render(
      <StudioStepper
        project={createProject()}
        activeStep="setup"
        onSelect={onSelect}
      />,
    );

    clickButton(/^4\. Final Review/);

    expect(onSelect).toHaveBeenCalledExactlyOnceWith("publish");
  });
});

describe("ReadinessStep", () => {
  const renderStep = (changes: Partial<StudioProject>) =>
    render(
      <ReadinessStep
        title="Substitutions"
        purpose="Review who was in the water."
        release="PR 4.2"
        project={createProject(changes)}
      />,
    );

  it("tells what is missing", () => {
    renderStep({});

    expect(screen.getAllByText("Not ready")).toHaveLength(2);
    expect(
      screen.getByText(
        "This step needs an analysis draft. It becomes available with PR 4.2.",
      ),
    ).toBeInTheDocument();
  });

  it("tells that everything is ready", () => {
    renderStep({
      stitchState: createStitchedState(),
      analysisState: createAnalysisState({ hasDraft: true }),
    });

    expect(screen.getAllByText("Ready")).toHaveLength(2);
    expect(
      screen.getByText(/The project has a draft for this step/),
    ).toBeInTheDocument();
  });

  it("tells that the results are out of date", () => {
    renderStep({
      stitchState: createStitchedState({ isStale: true }),
      analysisState: createAnalysisState({ hasDraft: true, isStale: true }),
    });

    expect(screen.getAllByText("Out of date")).toHaveLength(2);
  });
});
