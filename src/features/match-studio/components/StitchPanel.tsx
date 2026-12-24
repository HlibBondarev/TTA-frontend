import React from "react";
import type {
  StudioActionFailure,
  UseStudioProjectResult,
} from "../hooks/useStudioProject";
import type {
  StudioProject,
  StudioSegmentMap,
} from "../types/studioEngineTypes";
import { getFileName } from "../utils/clipPathUtils";
import {
  formatDuration,
  formatFps,
  formatProbe,
  isJobActive,
} from "../utils/studioFormatUtils";
import { JobProgress } from "./JobProgress";
import {
  HeaderCell,
  StudioBadge,
  StudioButton,
  StudioNotice,
  StudioPanel,
} from "./StudioControls";

const COLUMNS = [
  "#",
  "Period",
  "Part",
  "Source file",
  "Source video",
  "Source length",
  "Place in the review video",
];

const SegmentMapTable: React.FC<{ segmentMap: StudioSegmentMap }> = ({
  segmentMap,
}) => (
  <div className="overflow-x-auto rounded-xl border border-gray-800">
    <table className="w-full border-collapse">
      <caption className="px-2 py-1.5 text-left text-xs font-bold text-gray-200">
        Segments of the review video
      </caption>
      <thead>
        <tr>
          {COLUMNS.map((column) => (
            <HeaderCell key={column}>{column}</HeaderCell>
          ))}
        </tr>
      </thead>
      <tbody>
        {segmentMap.segments.map((segment) => (
          <tr
            key={segment.segmentIndex}
            className="border-t border-gray-800 text-xs text-gray-200"
          >
            <td className="px-2 py-1.5">{segment.segmentIndex + 1}</td>
            <td className="px-2 py-1.5">{segment.periodNumber}</td>
            <td className="px-2 py-1.5">{segment.orderInPeriod + 1}</td>
            <td className="px-2 py-1.5" title={segment.sourcePath}>
              {getFileName(segment.sourcePath)}
            </td>
            <td className="px-2 py-1.5">
              {`${segment.sourceWidth}×${segment.sourceHeight} · ${formatFps(segment.sourceFps)}`}
            </td>
            <td className="px-2 py-1.5">
              {formatDuration(segment.sourceDurationSec)}
            </td>
            <td className="px-2 py-1.5">
              {`${formatDuration(segment.stitchedStartSec)} – ${formatDuration(segment.stitchedEndSec)}`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export interface JobPanelProps {
  project: StudioProject;
  studio: Pick<
    UseStudioProjectResult,
    | "isDirty"
    | "pendingAction"
    | "failure"
    | "startStitch"
    | "cancelStitch"
    | "startAnalysis"
    | "cancelAnalysis"
  >;
}

/** Why the clips cannot be stitched now; `null` when they can. */
const getStitchBlocker = ({
  project,
  studio,
}: JobPanelProps): string | null => {
  if (project.periodClips.length === 0) return "Add at least one clip first.";
  if (studio.isDirty) return "Save the project first.";
  return isJobActive(project.analysisState)
    ? "Wait for the analysis or cancel it first."
    : null;
};

const isStitchFailure = (
  failure: StudioActionFailure | null,
): failure is StudioActionFailure =>
  failure?.action === "startStitch" || failure?.action === "cancelStitch";

/** Joins the period clips into one 1080p review video. */
export const StitchPanel: React.FC<JobPanelProps> = ({ project, studio }) => {
  const { stitchState } = project;
  const { reviewVideoProbe, segmentMap } = stitchState;
  const { pendingAction, failure } = studio;
  const isActive = isJobActive(stitchState);
  const blocker = getStitchBlocker({ project, studio });

  return (
    <StudioPanel
      title="Stitch 1080p Review Video"
      description="Joins all clips in match order; the original files stay unchanged."
      actions={
        isActive ? (
          <StudioButton
            variant="danger"
            disabled={pendingAction !== null}
            onClick={() => void studio.cancelStitch()}
          >
            {pendingAction === "cancelStitch" ? "Cancelling…" : "Cancel Stitch"}
          </StudioButton>
        ) : (
          <StudioButton
            variant="primary"
            disabled={blocker !== null || pendingAction !== null}
            onClick={() => void studio.startStitch()}
          >
            Start Stitch
          </StudioButton>
        )
      }
    >
      <JobProgress name="Stitch" state={stitchState} />
      {!isActive && blocker && (
        <StudioNotice tone="info">{blocker}</StudioNotice>
      )}
      {isStitchFailure(failure) && (
        <StudioNotice tone="error">{failure.message}</StudioNotice>
      )}
      {stitchState.isStale && (
        <StudioNotice tone="warning">
          <StudioBadge tone="warning">Stale</StudioBadge> The clips have changed
          since this review video was made. Stitch them again.
        </StudioNotice>
      )}
      {reviewVideoProbe && (
        <p className="text-xs text-gray-300">
          <strong>Review video:</strong>
          {` ${formatProbe(reviewVideoProbe)}`}
        </p>
      )}
      {segmentMap && <SegmentMapTable segmentMap={segmentMap} />}
    </StudioPanel>
  );
};
