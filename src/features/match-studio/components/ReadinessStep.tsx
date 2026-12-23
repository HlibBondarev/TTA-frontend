import React from "react";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  getDraftReadiness,
  getVideoReadiness,
  type Readiness,
} from "../utils/studioSteps";
import {
  StudioBadge,
  StudioNotice,
  StudioPanel,
  type StudioTone,
} from "./StudioControls";

const READINESS_VIEWS: Readonly<
  Record<Readiness, { label: string; tone: StudioTone }>
> = {
  ready: { label: "Ready", tone: "success" },
  outdated: { label: "Out of date", tone: "warning" },
  missing: { label: "Not ready", tone: "neutral" },
};

const ReadinessCard: React.FC<{ title: string; readiness: Readiness }> = ({
  title,
  readiness,
}) => {
  const { label, tone } = READINESS_VIEWS[readiness];
  return (
    <div className="flex items-center justify-between rounded-xl border border-gray-800 bg-gray-950/60 p-3 text-xs text-gray-200">
      <span className="font-bold">{title}</span>
      <StudioBadge tone={tone}>{label}</StudioBadge>
    </div>
  );
};

export interface ReadinessStepProps {
  title: string;
  /** What the step will be used for. */
  purpose: string;
  /** Pull request that adds the step. */
  release: string;
  project: StudioProject;
}

/** Read-only preview of a later step: tells whether its inputs exist already. */
export const ReadinessStep: React.FC<ReadinessStepProps> = ({
  title,
  purpose,
  release,
  project,
}) => {
  const draft = getDraftReadiness(project);
  return (
    <StudioPanel title={title} description={purpose}>
      <div className="grid grid-cols-2 gap-3">
        <ReadinessCard
          title="Review video"
          readiness={getVideoReadiness(project)}
        />
        <ReadinessCard title="Analysis draft" readiness={draft} />
      </div>
      <StudioNotice tone="info">
        {draft === "missing"
          ? `This step needs an analysis draft. It becomes available with ${release}.`
          : `The project has a draft for this step, which becomes available with ${release}.`}
      </StudioNotice>
    </StudioPanel>
  );
};
