import React, { useId, useState } from "react";
import type { StudioActionFailure } from "../hooks/useStudioProject";
import type {
  GoalSide,
  StudioAnalyzeRequest,
  StudioProject,
} from "../types/studioEngineTypes";
import { isJobActive } from "../utils/studioFormatUtils";
import { getVideoReadiness } from "../utils/studioSteps";
import { CapColorHintSelect } from "./CapColorHintSelect";
import { JobProgress } from "./JobProgress";
import type { JobPanelProps } from "./StitchPanel";
import {
  StudioBadge,
  StudioButton,
  StudioNotice,
  StudioPanel,
  StudioSelect,
} from "./StudioControls";

const DEFAULT_OPTIONS: StudioAnalyzeRequest = {
  skipPass2: false,
  homeCapColorHint: null,
  period1HomeDefendedSide: null,
};

const GOAL_SIDE_OPTIONS: readonly { value: GoalSide | ""; label: string }[] = [
  { value: "", label: "Auto (from the swim-offs)" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
];

/** Why the project cannot be analyzed now; `null` when it can. */
const getAnalysisBlocker = ({
  project,
  studio,
}: JobPanelProps): string | null => {
  if (isJobActive(project.stitchState)) {
    return "Wait for the stitch or cancel it first.";
  }
  if (getVideoReadiness(project) === "missing") {
    return "Stitch the review video first.";
  }
  return studio.isDirty ? "Save the project first." : null;
};

/** Things that do not stop an analysis but make its result worse. */
const getWarnings = (project: StudioProject): string[] => {
  const warnings: string[] = [];
  const errorCount = project.protocol?.validation.errorCount ?? 0;
  if (errorCount > 0) {
    warnings.push(
      `The protocol still has ${errorCount} unresolved error(s). Correct them first, because the analysis relies on its rows.`,
    );
  }
  if (getVideoReadiness(project) === "outdated") {
    warnings.push(
      "The review video is older than the clips. Stitch them again before the analysis.",
    );
  }
  return warnings;
};

const isAnalysisFailure = (
  failure: StudioActionFailure | null,
): failure is StudioActionFailure =>
  failure?.action === "startAnalysis" || failure?.action === "cancelAnalysis";

interface AnalysisOptionsProps {
  options: StudioAnalyzeRequest;
  hasProtocol: boolean;
  onChange: (options: StudioAnalyzeRequest) => void;
}

const AnalysisOptions: React.FC<AnalysisOptionsProps> = ({
  options,
  hasProtocol,
  onChange,
}) => {
  const skipId = useId();
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <StudioSelect
          label="Goal defended by the home team in period 1"
          value={options.period1HomeDefendedSide ?? ""}
          options={GOAL_SIDE_OPTIONS}
          onChange={(value) =>
            onChange({
              ...options,
              period1HomeDefendedSide:
                value === "left" || value === "right" ? value : null,
            })
          }
        />
        {!hasProtocol && (
          <CapColorHintSelect
            value={options.homeCapColorHint}
            onChange={(homeCapColorHint) =>
              onChange({ ...options, homeCapColorHint })
            }
          />
        )}
      </div>
      <details className="text-xs text-gray-300">
        <summary className="cursor-pointer font-semibold">
          Advanced options
        </summary>
        <div className="mt-2 flex items-center gap-2">
          <input
            id={skipId}
            type="checkbox"
            checked={options.skipPass2}
            onChange={(event) =>
              onChange({ ...options, skipPass2: event.target.checked })
            }
          />
          <label htmlFor={skipId}>
            Skip pass 2 (faster, but players of the open play stay unknown)
          </label>
        </div>
      </details>
    </div>
  );
};

/** Finds the events of both teams in the review video. */
export const AnalysisPanel: React.FC<JobPanelProps> = ({ project, studio }) => {
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const { analysisState, protocol } = project;
  const { pendingAction, failure } = studio;
  const hasProtocol = protocol !== null;
  const isActive = isJobActive(analysisState);
  const blocker = getAnalysisBlocker({ project, studio });

  const startAnalysis = () =>
    void studio.startAnalysis({
      ...options,
      // A protocol knows the cap colors itself.
      homeCapColorHint: hasProtocol ? null : options.homeCapColorHint,
    });

  return (
    <StudioPanel
      title="Dual-Team Analysis"
      description="Uses paid Gemini requests; the draft of the last successful analysis stays available."
      actions={
        isActive ? (
          <StudioButton
            variant="danger"
            disabled={pendingAction !== null}
            onClick={() => void studio.cancelAnalysis()}
          >
            {pendingAction === "cancelAnalysis"
              ? "Cancelling…"
              : "Cancel Analysis"}
          </StudioButton>
        ) : (
          <StudioButton
            variant="primary"
            disabled={blocker !== null || pendingAction !== null}
            onClick={startAnalysis}
          >
            Start Analysis
          </StudioButton>
        )
      }
    >
      <JobProgress name="Analysis" state={analysisState} />
      {isAnalysisFailure(failure) && (
        <StudioNotice tone="error">{failure.message}</StudioNotice>
      )}
      {analysisState.hasDraft && (
        <StudioNotice tone={analysisState.isStale ? "warning" : "success"}>
          <StudioBadge tone={analysisState.isStale ? "warning" : "success"}>
            {analysisState.isStale ? "Stale" : "Draft"}
          </StudioBadge>
          {analysisState.isStale
            ? " The project has changed since the draft was made. Analyze it again."
            : " The analysis draft is ready."}
        </StudioNotice>
      )}
      {!isActive && (
        <>
          <AnalysisOptions
            options={options}
            hasProtocol={hasProtocol}
            onChange={setOptions}
          />
          {getWarnings(project).map((warning) => (
            <StudioNotice key={warning} tone="warning">
              {warning}
            </StudioNotice>
          ))}
          {blocker && <StudioNotice tone="info">{blocker}</StudioNotice>}
        </>
      )}
    </StudioPanel>
  );
};
