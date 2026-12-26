import React from "react";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import type { UseStudioDraftResult } from "../hooks/useStudioDraft";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProject } from "../types/studioEngineTypes";
import { isJobActive } from "../utils/studioFormatUtils";
import type { StudioStepId } from "../utils/studioSteps";
import { DraftStep } from "./DraftStep";
import { ReattributeBar } from "./ReattributeBar";
import { SubstitutionWorkspace } from "./SubstitutionWorkspace";

export interface SubstitutionsStepProps {
  client: StudioEngineClient;
  project: StudioProject;
  studio: Pick<
    UseStudioProjectResult,
    "edit" | "reattribute" | "pendingAction" | "failure"
  >;
  /** Draft that this step shares with the final review. */
  draftState: UseStudioDraftResult;
  /** Whether the final review has edits, which a new revision of the draft would discard. */
  hasReviewEdits: boolean;
  /** Whether the step is shown; it stays mounted while another one is. */
  isActive: boolean;
  onOpenStep: (step: StudioStepId) => void;
}

/** Third step: enters who was in the water, so that every event gets the right player. */
export const SubstitutionsStep: React.FC<SubstitutionsStepProps> = ({
  client,
  project,
  studio,
  draftState,
  hasReviewEdits,
  isActive,
  onOpenStep,
}) => {
  const confirm = useStudioConfirm();
  const { delta, applyDraft, reload } = draftState;

  const reattribute = async (rescanUnresolvedCrops: boolean) => {
    const nextDraft = await studio.reattribute(rescanUnresolvedCrops);
    if (nextDraft) {
      applyDraft(nextDraft);
    } else {
      // The engine may have finished although its answer got lost.
      reload();
    }
  };

  const requestReattribution = (rescanUnresolvedCrops: boolean) => {
    const start = () => void reattribute(rescanUnresolvedCrops);
    if (!hasReviewEdits) {
      start();
      return;
    }
    confirm({
      title: "Discard Review Edits",
      message:
        "The final review has edits. They belong to the current revision of the draft and are lost when the players are found again.",
      confirmLabel: "Discard and Re-attribute",
      onConfirm: start,
    });
  };

  return (
    <DraftStep
      title="Substitutions"
      description="Enter who was in the water, so that every event gets the right player."
      project={project}
      draftState={draftState}
      onOpenStep={onOpenStep}
    >
      {(draft) => (
        <>
          <SubstitutionWorkspace
            key={project.stitchState.completedAt}
            client={client}
            project={project}
            draft={draft}
            isActive={isActive}
            onEdit={studio.edit}
          />
          <ReattributeBar
            draft={draft}
            delta={delta}
            pendingAction={studio.pendingAction}
            failure={studio.failure}
            blocker={
              isJobActive(project.analysisState)
                ? "Wait for the running analysis or cancel it first."
                : null
            }
            onReattribute={requestReattribution}
            onContinue={() => onOpenStep("publish")}
          />
        </>
      )}
    </DraftStep>
  );
};
