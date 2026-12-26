import React from "react";
import {
  ErrorState,
  LoadingState,
} from "../../tournaments/components/TournamentStatus";
import type { UseStudioDraftResult } from "../hooks/useStudioDraft";
import type {
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  getDraftReadiness,
  getStaleNotices,
  getVideoReadiness,
  type StudioStepId,
} from "../utils/studioSteps";
import { StudioButton, StudioNotice, StudioPanel } from "./StudioControls";

export interface DraftStepProps {
  title: string;
  description: string;
  project: StudioProject;
  draftState: UseStudioDraftResult;
  onOpenStep: (step: StudioStepId) => void;
  children: (draft: StudioAnalysisDraft) => React.ReactNode;
}

/** Shows a step that works on the review video and the analysis draft as soon as both exist. */
export const DraftStep: React.FC<DraftStepProps> = ({
  title,
  description,
  project,
  draftState,
  onOpenStep,
  children,
}) => {
  const { draft, errorMessage, reload } = draftState;
  const isVideoMissing = getVideoReadiness(project) === "missing";
  if (isVideoMissing || getDraftReadiness(project) === "missing") {
    return (
      <StudioPanel title={title} description={description}>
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
  }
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
      {draft && children(draft)}
    </>
  );
};
