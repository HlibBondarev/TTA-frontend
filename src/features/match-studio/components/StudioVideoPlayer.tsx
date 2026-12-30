import React from "react";
import type { UseReviewVideoResult } from "../hooks/useReviewVideo";
import {
  PLAYBACK_RATES,
  type StudioPlayback,
} from "../hooks/useStudioPlayback";
import type { DeadInterval } from "../utils/deadTimeSkipUtils";
import { formatDuration } from "../utils/studioFormatUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { StudioBadge, StudioButton, StudioNotice } from "./StudioControls";

const BACKWARD_STEPS: readonly number[] = [-5, -1];
const FORWARD_STEPS: readonly number[] = [1, 5];

const formatStep = (stepSec: number): string =>
  `${stepSec > 0 ? "+" : "−"}${Math.abs(stepSec)}s`;

const StepButtons: React.FC<{
  steps: readonly number[];
  onStep: (stepSec: number) => void;
}> = ({ steps, onStep }) =>
  steps.map((stepSec) => (
    <StudioButton key={stepSec} onClick={() => onStep(stepSec)}>
      {formatStep(stepSec)}
    </StudioButton>
  ));

export interface StudioVideoPlayerProps {
  playback: StudioPlayback;
  source: UseReviewVideoResult;
  /** Dead time that the video shows right now. */
  deadInterval: DeadInterval | null;
  /** Shortcuts of the step besides those of the video. */
  shortcuts?: React.ReactNode;
  /** Drawn over the video. It has to let the mouse through to the controls of the browser. */
  overlay?: React.ReactNode;
}

/** Review video with everything that is needed to go through a match quickly. */
export const StudioVideoPlayer: React.FC<StudioVideoPlayerProps> = ({
  playback,
  source,
  deadInterval,
  shortcuts = "Esc: clear the selected player",
  overlay,
}) => {
  const { videoRef, videoHandlers, rate, isPlaying, isSkipEnabled } = playback;
  return (
    <div className="space-y-2">
      <div className="relative">
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          aria-label="Review video"
          className="aspect-video w-full rounded-xl bg-black"
          {...videoHandlers}
          onLoadedMetadata={source.handleLoaded}
          onError={source.handleError}
        >
          <track kind="captions" label="No captions" />
        </video>
        {overlay}
      </div>
      {source.errorMessage && (
        <StudioNotice
          tone="error"
          actions={
            <StudioButton onClick={source.retry}>Reload Video</StudioButton>
          }
        >
          {source.errorMessage}
        </StudioNotice>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1">
          <StepButtons steps={BACKWARD_STEPS} onStep={playback.step} />
          <StudioButton
            variant="primary"
            className="w-16"
            onClick={playback.togglePlay}
          >
            {isPlaying ? "Pause" : "Play"}
          </StudioButton>
          <StepButtons steps={FORWARD_STEPS} onStep={playback.step} />
          <span className="w-16 text-center font-mono text-xs text-gray-100">
            {formatVideoTime(playback.currentSec)}
          </span>
        </div>
        <fieldset className="flex gap-1">
          <legend className="sr-only">Playback speed</legend>
          {PLAYBACK_RATES.map((option) => (
            <StudioButton
              key={option}
              variant={option === rate ? "primary" : "secondary"}
              aria-pressed={option === rate}
              onClick={() => playback.setRate(option)}
            >
              {`${option}x`}
            </StudioButton>
          ))}
        </fieldset>
        <div className="flex items-center gap-2">
          <StudioButton
            variant={isSkipEnabled ? "primary" : "secondary"}
            aria-pressed={isSkipEnabled}
            onClick={playback.toggleSkip}
          >
            Skip Dead Time (3s buffer)
          </StudioButton>
          <output>
            <StudioBadge tone={deadInterval ? "warning" : "success"}>
              {deadInterval
                ? `Dead time until ${formatDuration(deadInterval.endSec)}`
                : "In play"}
            </StudioBadge>
          </output>
        </div>
      </div>
      <p className="text-[11px] text-gray-500">
        {"Space: play or pause · ← →: 1 second · Shift + ← →: 5 seconds · "}
        {shortcuts}
      </p>
    </div>
  );
};
