import React from "react";
import {
  ErrorState,
  LoadingState,
} from "../../tournaments/components/TournamentStatus";
import { useStudioDraft } from "../hooks/useStudioDraft";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProject } from "../types/studioEngineTypes";
import { isJobActive } from "../utils/studioFormatUtils";
import {
  getDraftReadiness,
  getVideoReadiness,
  type StudioStepId,
} from "../utils/studioSteps";
import { ReattributeBar } from "./ReattributeBar";
import { StudioButton, StudioNotice, StudioPanel } from "./StudioControls";
import { SubstitutionWorkspace } from "./SubstitutionWorkspace";

/** Things that do not stop the work but may make it useless. */
const getStaleNotices = (project: StudioProject): string[] => {
  const notices: string[] = [];
  if (getVideoReadiness(project) === "outdated") {
    notices.push(
      "The review video is older than the clips. Stitch them again first, because all times may change.",
    );
  }
  if (getDraftReadiness(project) === "outdated") {
    notices.push(
      "The project has changed since the draft was made. Analyze it again to update the events.",
    );
  }
  return notices;
};

export interface SubstitutionsStepProps {
  client: StudioEngineClient;
  project: StudioProject;
  studio: Pick<
    UseStudioProjectResult,
    "edit" | "reattribute" | "pendingAction" | "failure"
  >;
  /** Whether the step is shown; it stays mounted while another one is. */
  isActive: boolean;
  onOpenStep: (step: StudioStepId) => void;
}

const AvailableStep: React.FC<SubstitutionsStepProps> = ({
  client,
  project,
  studio,
  isActive,
  onOpenStep,
}) => {
  const { draft, delta, errorMessage, applyDraft, reload } = useStudioDraft(
    client,
    project,
  );

  const reattribute = async (rescanUnresolvedCrops: boolean) => {
    const nextDraft = await studio.reattribute(rescanUnresolvedCrops);
    if (nextDraft) {
      applyDraft(nextDraft);
    } else {
      // The engine may have finished although its answer got lost.
      reload();
    }
  };

  return (
    <>
      {getStaleNotices(project).map((notice) => (
        <StudioNotice key={notice} tone="warning">
          {notice}
        </StudioNotice>
      ))}
      {errorMessage && <ErrorState message={errorMessage} onRetry={reload} />}
      {!draft && !errorMessage && (
        <LoadingState message="Loading analysis draft..." />
      )}
      {draft && (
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
            onReattribute={(rescan) => void reattribute(rescan)}
            onContinue={() => onOpenStep("publish")}
          />
        </>
      )}
    </>
  );
};

/** Third step: enters who was in the water, so that every event gets the right player. */
export const SubstitutionsStep: React.FC<SubstitutionsStepProps> = (props) => {
  const { project, onOpenStep } = props;
  const isVideoMissing = getVideoReadiness(project) === "missing";
  if (!isVideoMissing && getDraftReadiness(project) !== "missing") {
    return <AvailableStep {...props} />;
  }
  return (
    <StudioPanel
      title="Substitutions"
      description="Enter who was in the water, so that every event gets the right player."
    >
      <StudioNotice
        tone="info"
        actions={
          <StudioButton
            variant="primary"
            onClick={() => onOpenStep("processing")}
          >
            Go to Stitch & Analysis
          </StudioButton>
        }
      >
        {isVideoMissing
          ? "This step needs the review video. Stitch the clips and analyze the match first."
          : "This step needs an analysis draft. Analyze the match first."}
      </StudioNotice>
    </StudioPanel>
  );
};
