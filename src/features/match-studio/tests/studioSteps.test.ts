import { describe, expect, it } from "vitest";
import type { StudioProject } from "../types/studioEngineTypes";
import { updateProtocolRow } from "../utils/protocolEditUtils";
import {
  describeStep,
  getDraftReadiness,
  getVideoReadiness,
} from "../utils/studioSteps";
import {
  createAnalysisState,
  createProject,
  createProtocol,
  createSnapshot,
  createStitchedState,
  createStitchState,
} from "./fixtures/studioFixtures";

describe("readiness", () => {
  it("follows the review video", () => {
    const describeVideo = (stitchState: StudioProject["stitchState"]) =>
      getVideoReadiness(createProject({ stitchState }));

    expect(describeVideo(createStitchState())).toBe("missing");
    expect(describeVideo(createStitchedState())).toBe("ready");
    expect(describeVideo(createStitchedState({ isStale: true }))).toBe(
      "outdated",
    );
  });

  it("follows the analysis draft", () => {
    const describeDraft = (changes: Partial<StudioProject["analysisState"]>) =>
      getDraftReadiness(
        createProject({ analysisState: createAnalysisState(changes) }),
      );

    expect(describeDraft({})).toBe("missing");
    expect(describeDraft({ hasDraft: true })).toBe("ready");
    expect(describeDraft({ hasDraft: true, isStale: true })).toBe("outdated");
  });
});

describe("describeStep", () => {
  it("summarizes the setup", () => {
    const protocol = createProtocol();
    const brokenProtocol = updateProtocolRow(protocol, createSnapshot(), 0, {
      clock: null,
    });

    expect(describeStep("setup", createProject())).toBe(
      "1 clip(s) · no protocol",
    );
    expect(describeStep("setup", createProject({ protocol }))).toBe(
      "1 clip(s) · protocol verified",
    );
    expect(
      describeStep("setup", createProject({ protocol: brokenProtocol })),
    ).toBe("1 clip(s) · 1 protocol error(s)");
  });

  it("shows the running job or the last results", () => {
    const active = { status: "processing", progressPercent: 40 } as const;

    expect(
      describeStep(
        "processing",
        createProject({ stitchState: createStitchState(active) }),
      ),
    ).toBe("Stitching 40%");
    expect(
      describeStep(
        "processing",
        createProject({ analysisState: createAnalysisState(active) }),
      ),
    ).toBe("Analyzing 40%");
    expect(
      describeStep(
        "processing",
        createProject({ stitchState: createStitchedState() }),
      ),
    ).toBe("Stitch: Completed · Analysis: Not Started");
  });

  it("tells whether the last steps have their draft", () => {
    const project = createProject({
      analysisState: createAnalysisState({ hasDraft: true }),
    });

    expect(describeStep("substitutions", createProject())).toBe(
      "Needs an analysis draft",
    );
    expect(describeStep("publish", project)).toBe("Draft is ready");
  });
});
