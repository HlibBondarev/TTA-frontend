import React from "react";
import type { StudioJobStatus } from "../types/studioEngineTypes";
import { isJobActive, JOB_STATUS_LABELS } from "../utils/studioFormatUtils";
import { StudioBadge, type StudioTone } from "./StudioControls";

const TONE_BY_STATUS: Readonly<Record<StudioJobStatus, StudioTone>> = {
  not_started: "neutral",
  queued: "info",
  processing: "info",
  completed: "success",
  failed: "error",
  cancelled: "warning",
};

export interface JobStatusBadgeProps {
  status: StudioJobStatus;
  progressPercent: number;
}

/** Status of a stitch or an analysis; a running job also shows its progress. */
export const JobStatusBadge: React.FC<JobStatusBadgeProps> = ({
  status,
  progressPercent,
}) => (
  <StudioBadge tone={TONE_BY_STATUS[status]}>
    {isJobActive({ status })
      ? `${JOB_STATUS_LABELS[status]} ${progressPercent}%`
      : JOB_STATUS_LABELS[status]}
  </StudioBadge>
);
