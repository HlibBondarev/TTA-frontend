import React from "react";
import type { StudioJobState } from "../types/studioEngineTypes";
import { formatStage, isJobActive } from "../utils/studioFormatUtils";
import { JobStatusBadge } from "./JobStatusBadge";
import { StudioNotice } from "./StudioControls";

export interface JobProgressProps {
  name: string;
  state: StudioJobState;
}

/** Status, stage, progress and error of a background job. */
export const JobProgress: React.FC<JobProgressProps> = ({ name, state }) => (
  <div className="space-y-2">
    <div className="flex items-center gap-3 text-xs text-gray-300">
      <JobStatusBadge
        status={state.status}
        progressPercent={state.progressPercent}
      />
      {isJobActive(state) && state.stage && (
        <span>{formatStage(state.stage)}</span>
      )}
    </div>
    {isJobActive(state) && (
      <progress
        aria-label={`${name} progress`}
        max={100}
        value={state.progressPercent}
        className="block h-2 w-full"
      />
    )}
    {state.errorMessage && (
      <StudioNotice tone="error">{state.errorMessage}</StudioNotice>
    )}
  </div>
);
