import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioStepper } from "../components/StudioStepper";
import { createProject } from "./fixtures/studioFixtures";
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
