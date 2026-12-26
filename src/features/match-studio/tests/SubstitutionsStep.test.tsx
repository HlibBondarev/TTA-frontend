import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import {
  SubstitutionsStep,
  type SubstitutionsStepProps,
} from "../components/SubstitutionsStep";
import { useStudioDraft } from "../hooks/useStudioDraft";
import type {
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  createAnalyzedProject,
  createDiagnostics,
  createDraft,
  createMatchVideo,
} from "./fixtures/draftFixtures";
import {
  getVideo,
  installMediaElement,
  scrubTo,
} from "./fixtures/mediaElement";
import {
  createAnalysisState,
  createEngineClientMock,
  createProject,
  createStitchedState,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import { clickText, getPanel } from "./fixtures/studioInteractions";

const REATTRIBUTE = "Re-attribute TTAs from Active Lineups";
const RESCAN = "Also rescan unresolved cap crops with Gemini (paid)";

let client: EngineClientMock;
const onOpenStep = vi.fn();
const reattribute = vi.fn<SubstitutionsStepProps["studio"]["reattribute"]>();

/** The open project holds the draft, because the final review uses it as well. */
const StepWithDraft = (props: Omit<SubstitutionsStepProps, "draftState">) => (
  <SubstitutionsStep
    {...props}
    draftState={useStudioDraft(props.client, props.project)}
  />
);

const renderStep = async (
  project: StudioProject = createAnalyzedProject(),
  studio: Partial<SubstitutionsStepProps["studio"]> = {},
  hasReviewEdits = false,
) => {
  const createStep = (current: StudioProject) => (
    <StudioConfirmProvider>
      <StepWithDraft
        client={client}
        project={current}
        studio={{
          edit: vi.fn(),
          reattribute,
          pendingAction: null,
          failure: null,
          ...studio,
        }}
        hasReviewEdits={hasReviewEdits}
        isActive
        onOpenStep={onOpenStep}
      />
    </StudioConfirmProvider>
  );
  const { rerender } = render(createStep(project));
  await act(async () => {});
  return {
    update: async (current: StudioProject) => {
      rerender(createStep(current));
      await act(async () => {});
    },
  };
};

const createNextDraft = (): StudioAnalysisDraft =>
  createDraft({
    revision: 2,
    diagnostics: createDiagnostics({
      resolvedActorCount: 120,
      unresolvedActorCount: 14,
    }),
  });

beforeEach(() => {
  installMediaElement();
  client = createEngineClientMock();
  client.getDraft.mockResolvedValue(createDraft());
  onOpenStep.mockClear();
  reattribute.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SubstitutionsStep: requirements", () => {
  it.each([
    [
      "a review video",
      createProject({ analysisState: createAnalysisState({ hasDraft: true }) }),
      "This step needs the review video. Stitch the clips and analyze the match first.",
    ],
    [
      "a draft",
      createProject({ stitchState: createStitchedState() }),
      "This step needs an analysis draft. Analyze the match first.",
    ],
  ])("asks for %s first", async (_case, project, message) => {
    await renderStep(project);

    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(client.createMediaToken).not.toHaveBeenCalled();
    clickText("Go to Stitch & Analysis");

    expect(onOpenStep).toHaveBeenCalledExactlyOnceWith("processing");
  });

  it("warns about an outdated video and draft, but does not stop the work", async () => {
    await renderStep(
      createAnalyzedProject({
        stitchState: { ...createMatchVideo(), isStale: true },
        analysisState: createAnalysisState({
          status: "completed",
          hasDraft: true,
          isStale: true,
        }),
      }),
    );

    expect(
      screen.getByText(/The review video is older than the clips/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The project has changed since the draft was made/),
    ).toBeInTheDocument();
    expect(getPanel("Lions")).toBeInTheDocument();
  });

  it("shows no warnings for a project that is up to date", async () => {
    await renderStep();

    expect(screen.queryByText(/older than the clips/)).not.toBeInTheDocument();
    expect(screen.queryByText(/has changed since/)).not.toBeInTheDocument();
  });

  it("explains a draft that cannot be loaded and tries again", async () => {
    client.getDraft.mockRejectedValueOnce(new Error("Cannot reach it."));
    await renderStep();
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach it.");
    expect(screen.queryByRole("region")).not.toBeInTheDocument();

    client.getDraft.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => clickText("Retry"));
    await act(async () => clickText("Retry"));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getPanel("Lions")).toBeInTheDocument();
  });

  it("tells that the draft is being loaded", async () => {
    client.getDraft.mockImplementationOnce(() => new Promise(() => {}));

    await renderStep();

    expect(screen.getByText("Loading analysis draft...")).toBeInTheDocument();
  });

  it("starts anew with another video", async () => {
    const project = createAnalyzedProject();
    const { update } = await renderStep(project);
    scrubTo(300);

    await update({ ...project, updatedAt: "2026-12-06T11:00:00Z" });
    expect(getVideo().currentTime).toBe(300);
    await update({
      ...project,
      stitchState: {
        ...project.stitchState,
        completedAt: "2026-12-06T11:00:00Z",
      },
    });

    expect(getVideo().currentTime).toBe(0);
  });
});

describe("SubstitutionsStep: re-attribution", () => {
  it("is free by default and shows what it has changed", async () => {
    reattribute.mockResolvedValue(createNextDraft());
    await renderStep();
    expect(
      screen.getByText("Draft revision 1 · 110 resolved · 24 unresolved"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(RESCAN)).not.toBeChecked();

    await act(async () => clickText(REATTRIBUTE));

    expect(reattribute).toHaveBeenCalledExactlyOnceWith(false);
    expect(
      screen.getByText("Draft revision 2 · 120 resolved · 14 unresolved"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Revision 1 → 2 · resolved 110 → 120 (+10) · unresolved 24 → 14 (−10) · warnings 0 → 0 (±0)",
      ),
    ).toBeInTheDocument();
    expect(client.getDraft).toHaveBeenCalledTimes(1);
  });

  it("asks before it discards the edits of the final review", async () => {
    reattribute.mockResolvedValue(createNextDraft());
    await renderStep(createAnalyzedProject(), {}, true);

    clickText(REATTRIBUTE);
    const dialog = screen.getByRole("dialog", { name: "Discard Review Edits" });
    expect(reattribute).not.toHaveBeenCalled();
    clickText("Cancel", dialog);
    expect(reattribute).not.toHaveBeenCalled();

    clickText(REATTRIBUTE);
    await act(async () => clickText("Discard and Re-attribute"));

    expect(reattribute).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.getByText(/^Draft revision 2/)).toBeInTheDocument();
  });

  it("asks for a paid rescan every time", async () => {
    reattribute.mockResolvedValue(createNextDraft());
    await renderStep();

    fireEvent.click(screen.getByLabelText(RESCAN));
    await act(async () => clickText(REATTRIBUTE));
    expect(reattribute).toHaveBeenLastCalledWith(true);
    expect(screen.getByLabelText(RESCAN)).not.toBeChecked();
    await act(async () => clickText(REATTRIBUTE));

    expect(reattribute).toHaveBeenLastCalledWith(false);
  });

  it("explains a rescan that the engine could not make", async () => {
    const warning =
      "Crop sheets that could not be read again: 3 (GEMINI_API_KEY is required.)";
    reattribute.mockResolvedValue(
      createDraft({
        revision: 2,
        diagnostics: createDiagnostics({ attributionWarnings: [warning] }),
      }),
    );
    await renderStep();
    fireEvent.click(screen.getByLabelText(RESCAN));

    await act(async () => clickText(REATTRIBUTE));

    expect(screen.getByText(warning)).toBeInTheDocument();
    expect(screen.getByText(/resolved 110 → 110 \(±0\)/)).toBeInTheDocument();
  });

  it("reads the draft again after a failure, because the answer may be lost", async () => {
    reattribute.mockResolvedValue(null);
    await renderStep(createAnalyzedProject(), {
      failure: { action: "reattribute", message: "The engine did not answer." },
    });
    client.getDraft.mockResolvedValue(createNextDraft());

    await act(async () => clickText(REATTRIBUTE));

    expect(reattribute).toHaveBeenCalledTimes(1);
    expect(client.getDraft).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The engine did not answer.",
    );
    expect(screen.getByText(/^Revision 1 → 2/)).toBeInTheDocument();
  });

  it.each([
    ["save", REATTRIBUTE, true],
    ["reattribute", "Re-attributing…", false],
  ] as const)(
    "waits while the project is busy with: %s",
    async (pendingAction, label, isRescanEnabled) => {
      await renderStep(createAnalyzedProject(), { pendingAction });

      expect(screen.getByText(label)).toBeDisabled();
      expect(screen.getByLabelText<HTMLInputElement>(RESCAN).disabled).toBe(
        !isRescanEnabled,
      );
    },
  );

  it("does not show failures of other actions", async () => {
    await renderStep(createAnalyzedProject(), {
      failure: { action: "save", message: "Not saved." },
    });

    expect(screen.queryByText("Not saved.")).not.toBeInTheDocument();
  });

  it("is not possible while the match is analyzed again", async () => {
    await renderStep(
      createAnalyzedProject({
        analysisState: createAnalysisState({
          status: "processing",
          hasDraft: true,
        }),
      }),
    );

    expect(screen.getByText(REATTRIBUTE)).toBeDisabled();
    expect(
      screen.getByText("Wait for the running analysis or cancel it first."),
    ).toBeInTheDocument();
  });

  it("leads to the final review", async () => {
    await renderStep();

    clickText("Continue to Final Review");

    expect(onOpenStep).toHaveBeenCalledExactlyOnceWith("publish");
  });
});
