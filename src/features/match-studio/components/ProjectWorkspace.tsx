import React, { useEffect, useState } from "react";
import {
  ErrorState,
  LoadingState,
} from "../../tournaments/components/TournamentStatus";
import {
  formatMatchNumber,
  formatMatchSchedule,
} from "../../tournaments/utils/tournamentHelpers";
import { useProtocolScanner } from "../hooks/useProtocolScanner";
import {
  useStudioProject,
  type UseStudioProjectResult,
} from "../hooks/useStudioProject";
import { useUnloadWarning } from "../hooks/useUnloadWarning";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProject } from "../types/studioEngineTypes";
import { hasBlankClipPath } from "../utils/periodClipUtils";
import { formatProjectMode } from "../utils/projectModeUtils";
import { isJobActive } from "../utils/studioFormatUtils";
import type { StudioStepId } from "../utils/studioSteps";
import { AnalysisPanel } from "./AnalysisPanel";
import { KeyPlayersPanel } from "./KeyPlayersPanel";
import { PeriodClipsPanel } from "./PeriodClipsPanel";
import { ProtocolPanel } from "./ProtocolPanel";
import { ReadinessStep } from "./ReadinessStep";
import { StitchPanel } from "./StitchPanel";
import { StudioBadge, StudioButton, StudioNotice } from "./StudioControls";
import { StudioStepper } from "./StudioStepper";
import { SubstitutionsStep } from "./SubstitutionsStep";

const BLANK_CLIP_MESSAGE =
  "Enter a path for every clip or delete the empty ones before saving.";

const BackButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <StudioButton onClick={onClick}>← Back to Projects</StudioButton>
);

interface ProjectToolbarProps {
  project: StudioProject;
  studio: UseStudioProjectResult;
  onBack: () => void;
}

const ProjectToolbar: React.FC<ProjectToolbarProps> = ({
  project,
  studio,
  onBack,
}) => {
  const { match, teams } = project.studioSnapshot;
  const { isDirty, pendingAction, failure, syncError } = studio;
  const isBlocked = hasBlankClipPath(project.periodClips);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <BackButton onClick={onBack} />
          <div>
            <h2 className="text-sm font-black text-gray-100">
              {`${teams.home.name} vs ${teams.guest.name}`}
            </h2>
            <p className="text-[11px] text-gray-400">
              {[
                match.tournamentName,
                formatMatchNumber(match.matchNumber),
                formatMatchSchedule(match.scheduledAt),
                formatProjectMode(project),
              ].join(" · ")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <output>
            <StudioBadge tone={isDirty ? "warning" : "success"}>
              {isDirty ? "Unsaved changes" : "All changes saved"}
            </StudioBadge>
          </output>
          <StudioButton
            variant="primary"
            disabled={!isDirty || isBlocked || pendingAction !== null}
            onClick={() => void studio.save()}
          >
            {pendingAction === "save" ? "Saving…" : "Save Project"}
          </StudioButton>
        </div>
      </div>
      {isBlocked && (
        <StudioNotice tone="warning">{BLANK_CLIP_MESSAGE}</StudioNotice>
      )}
      {failure?.action === "save" && (
        <StudioNotice tone="error">{failure.message}</StudioNotice>
      )}
      {syncError && (
        <ErrorState message={syncError} onRetry={studio.reload} />
      )}
    </div>
  );
};

/**
 * A step is mounted when it is opened for the first time, because it may load a lot of data. After
 * that it stays mounted, so its unfinished input is not lost.
 */
const StepPanel: React.FC<{
  isActive: boolean;
  children: React.ReactNode;
}> = ({ isActive, children }) => {
  const [wasOpened, setWasOpened] = useState(isActive);
  if (isActive && !wasOpened) setWasOpened(true);
  return (
    <div hidden={!isActive} className={isActive ? "space-y-4" : undefined}>
      {wasOpened && children}
    </div>
  );
};

interface OpenProjectProps extends Omit<ProjectWorkspaceProps, "projectId"> {
  project: StudioProject;
  studio: UseStudioProjectResult;
}

const OpenProject: React.FC<OpenProjectProps> = ({
  client,
  project,
  studio,
  onBack,
  onUnsavedWorkChange,
}) => {
  const [step, setStep] = useState<StudioStepId>("setup");
  const { studioSnapshot: snapshot } = project;
  const { edit, isDirty } = studio;
  const scanner = useProtocolScanner(client, snapshot, (protocol) =>
    edit({ protocol }),
  );

  const hasUnsavedWork = isDirty || scanner.isScanning;
  useUnloadWarning(hasUnsavedWork);
  useEffect(() => {
    onUnsavedWorkChange(hasUnsavedWork);
    return () => onUnsavedWorkChange(false);
  }, [hasUnsavedWork, onUnsavedWorkChange]);

  return (
    <div className="space-y-4">
      <ProjectToolbar project={project} studio={studio} onBack={onBack} />
      <StudioStepper project={project} activeStep={step} onSelect={setStep} />
      <StepPanel isActive={step === "setup"}>
        <PeriodClipsPanel
          clips={project.periodClips}
          periodsCount={snapshot.sportConfiguration.periodsCount}
          isLocked={isJobActive(project.stitchState)}
          onChange={(periodClips) => edit({ periodClips })}
        />
        <KeyPlayersPanel project={project} onEdit={edit} />
        <ProtocolPanel
          protocol={project.protocol}
          snapshot={snapshot}
          scanner={scanner}
          onChange={(protocol) => edit({ protocol })}
        />
      </StepPanel>
      <StepPanel isActive={step === "processing"}>
        <StitchPanel project={project} studio={studio} />
        <AnalysisPanel project={project} studio={studio} />
      </StepPanel>
      <StepPanel isActive={step === "substitutions"}>
        <SubstitutionsStep
          client={client}
          project={project}
          studio={studio}
          isActive={step === "substitutions"}
          onOpenStep={setStep}
        />
      </StepPanel>
      <StepPanel isActive={step === "publish"}>
        <ReadinessStep
          title="Final Review & Publish"
          purpose="Check the events of both teams against the video and publish them to TTA."
          release="PR 4.3"
          project={project}
        />
      </StepPanel>
    </div>
  );
};

export interface ProjectWorkspaceProps {
  client: StudioEngineClient;
  projectId: string;
  onBack: () => void;
  /** Reports changes or a running scan that would be lost when the project is closed. */
  onUnsavedWorkChange: (hasUnsavedWork: boolean) => void;
}

/** Workspace of one project; mount it anew (`key`) for another project. */
export const ProjectWorkspace: React.FC<ProjectWorkspaceProps> = ({
  projectId,
  ...props
}) => {
  const studio = useStudioProject(props.client, projectId);
  const { project, syncError } = studio;
  if (project) {
    return <OpenProject {...props} project={project} studio={studio} />;
  }
  return (
    <div className="space-y-4">
      <BackButton onClick={props.onBack} />
      {syncError ? (
        <ErrorState message={syncError} onRetry={studio.reload} />
      ) : (
        <LoadingState message="Loading project..." />
      )}
    </div>
  );
};
