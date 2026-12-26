import type {
  ProtocolParseResponse,
  StudioProject,
} from "../types/studioEngineTypes";
import { isJobActive, JOB_STATUS_LABELS } from "./studioFormatUtils";

export type StudioStepId =
  | "setup"
  | "processing"
  | "substitutions"
  | "publish";

export const STUDIO_STEPS: readonly { id: StudioStepId; title: string }[] = [
  { id: "setup", title: "Match, Clips & Protocol" },
  { id: "processing", title: "Stitch & Dual-Team Analysis" },
  { id: "substitutions", title: "Substitutions" },
  { id: "publish", title: "Final Review & Publish" },
];

/** Tells whether a step works on the analysis draft. */
export const isDraftStep = (step: StudioStepId): boolean =>
  step === "substitutions" || step === "publish";

export type Readiness = "ready" | "outdated" | "missing";

const getReadiness = (exists: boolean, state: { isStale: boolean }) => {
  if (!exists) return "missing";
  return state.isStale ? "outdated" : "ready";
};

/** State of the review video, which needs a successful stitch. */
export const getVideoReadiness = ({ stitchState }: StudioProject): Readiness =>
  getReadiness(stitchState.reviewVideoFilename !== null, stitchState);

/** State of the analysis draft, which the last two steps work on. */
export const getDraftReadiness = ({
  analysisState,
}: StudioProject): Readiness =>
  getReadiness(analysisState.hasDraft, analysisState);

/** Things that do not stop the work on a draft but may make it useless. */
export const getStaleNotices = (project: StudioProject): string[] => {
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

const DRAFT_STATUS: Readonly<Record<Readiness, string>> = {
  ready: "Draft is ready",
  outdated: "Draft is out of date",
  missing: "Needs an analysis draft",
};

const describeProtocol = (protocol: ProtocolParseResponse | null): string => {
  if (!protocol) return "no protocol";
  return protocol.validation.isValid
    ? "protocol verified"
    : `${protocol.validation.errorCount} protocol error(s)`;
};

const describeProcessing = ({
  stitchState,
  analysisState,
}: StudioProject): string => {
  if (isJobActive(stitchState)) {
    return `Stitching ${stitchState.progressPercent}%`;
  }
  if (isJobActive(analysisState)) {
    return `Analyzing ${analysisState.progressPercent}%`;
  }
  return `Stitch: ${JOB_STATUS_LABELS[stitchState.status]} · Analysis: ${JOB_STATUS_LABELS[analysisState.status]}`;
};

/** One line about the progress of a step, shown in the stepper. */
export const describeStep = (
  step: StudioStepId,
  project: StudioProject,
): string => {
  if (step === "setup") {
    return `${project.periodClips.length} clip(s) · ${describeProtocol(project.protocol)}`;
  }
  return step === "processing"
    ? describeProcessing(project)
    : DRAFT_STATUS[getDraftReadiness(project)];
};
