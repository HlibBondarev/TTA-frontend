import type {
  GeminiUsage,
  StudioClipProbe,
  StudioJobState,
  StudioJobStatus,
} from "../types/studioEngineTypes";

const LOCALE = "en-US";
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FPS_DECIMALS = 2;
const COST_DECIMALS = 4;

export const JOB_STATUS_LABELS: Readonly<Record<StudioJobStatus, string>> = {
  not_started: "Not Started",
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const isJobActive = ({
  status,
}: Pick<StudioJobState, "status">): boolean =>
  status === "queued" || status === "processing";

const pad = (value: number): string => String(value).padStart(2, "0");

/** Formats a video time, e.g. `9:05` or `1:02:03`. */
export const formatDuration = (durationSec: number): string => {
  const totalSeconds = Math.round(durationSec);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const minutes = totalMinutes % MINUTES_PER_HOUR;
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
};

export const formatFps = (fps: number): string =>
  `${Number(fps.toFixed(FPS_DECIMALS))} fps`;

/** Summary of a measured video, e.g. `3840×2160 · 59.94 fps · 9:05 · hevc`. */
export const formatProbe = (probe: StudioClipProbe): string =>
  [
    `${probe.width}×${probe.height}`,
    formatFps(probe.fps),
    formatDuration(probe.durationSec),
    probe.codecName,
    probe.hasAudio ? "audio" : "no audio",
  ].join(" · ");

/** Turns a stage name of the engine such as `loading_models` into `Loading models`. */
export const formatStage = (stage: string): string => {
  const text = stage.replaceAll("_", " ").trim();
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

const formatCount = (count: number | null): string =>
  count === null ? "unknown" : new Intl.NumberFormat(LOCALE).format(count);

const formatCost = ({ estimatedCost }: GeminiUsage): string =>
  typeof estimatedCost?.totalCostUsd === "number"
    ? `about $${estimatedCost.totalCostUsd.toFixed(COST_DECIMALS)}`
    : "cost not available";

/** Tokens and estimated cost of a scan, e.g. `gemini-x · 12,345 tokens · about $0.0123`. */
export const formatGeminiUsage = (geminiUsage: GeminiUsage): string =>
  [
    geminiUsage.model ?? "Gemini",
    `${formatCount(geminiUsage.usage.totalTokens)} tokens`,
    formatCost(geminiUsage),
  ].join(" · ");
