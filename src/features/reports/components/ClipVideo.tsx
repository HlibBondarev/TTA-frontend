import React, { useRef, useState } from "react";
import { usePlayerShortcuts } from "../../match-studio/hooks/usePlayerShortcuts";
import { useClipPlayback, type ClipPlayback } from "../hooks/useClipPlayback";
import { formatClipTime } from "../utils/videoClipUtils";
import { ClipButton, ClipLink, ClipNotice } from "./ClipControls";

const PLAYBACK_RATES: readonly number[] = [0.5, 1, 1.5, 2];
const BACKWARD_STEPS: readonly number[] = [-5, -1];
const FORWARD_STEPS: readonly number[] = [1, 5];

const StepButtons: React.FC<{
  steps: readonly number[];
  onStep: (stepSec: number) => void;
}> = ({ steps, onStep }) =>
  steps.map((stepSec) => (
    <ClipButton key={stepSec} onClick={() => onStep(stepSec)}>
      {`${stepSec > 0 ? "+" : ""}${stepSec}s`}
    </ClipButton>
  ));

const TransportBar: React.FC<{ playback: ClipPlayback }> = ({ playback }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
    <div className="flex flex-wrap items-center gap-1">
      <StepButtons steps={BACKWARD_STEPS} onStep={playback.step} />
      <ClipButton isPrimary className="w-16" onClick={playback.togglePlay}>
        {playback.isPlaying ? "Pause" : "Play"}
      </ClipButton>
      <StepButtons steps={FORWARD_STEPS} onStep={playback.step} />
      <ClipButton onClick={playback.restart}>Restart (-2s)</ClipButton>
      <span
        title="Position in the video"
        className="min-w-14 text-center font-mono text-xs text-gray-100"
      >
        {formatClipTime(playback.currentSec)}
      </span>
    </div>
    <fieldset className="flex gap-1">
      <legend className="sr-only">Playback speed</legend>
      {PLAYBACK_RATES.map((rate) => (
        <ClipButton
          key={rate}
          isPrimary={rate === playback.rate}
          aria-pressed={rate === playback.rate}
          onClick={() => playback.setRate(rate)}
        >
          {`${rate}x`}
        </ClipButton>
      ))}
    </fieldset>
  </div>
);

interface ClipVideoProps {
  playback: ClipPlayback;
  /** Omitted if the address holds a token that is replaced while the video is open. */
  src?: string;
  onLoaded: () => void;
  onError: () => void;
  /** Message below the video. */
  children?: React.ReactNode;
}

/** HTML5 video with the controls and the keyboard shortcuts that all clips share. */
export const ClipVideo: React.FC<ClipVideoProps> = ({
  playback,
  src,
  onLoaded,
  onError,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const { videoRef, videoHandlers, togglePlay, step } = playback;
  usePlayerShortcuts(containerRef, { togglePlay, step });

  return (
    <div ref={containerRef} className="space-y-3">
      <video
        ref={videoRef}
        src={src}
        controls
        playsInline
        preload="metadata"
        aria-label="Video clip"
        className="aspect-video w-full rounded-xl bg-black"
        {...videoHandlers}
        onLoadedMetadata={onLoaded}
        onError={onError}
      >
        <track kind="captions" label="No captions" />
      </video>
      {children}
      <TransportBar playback={playback} />
      <p className="text-[11px] text-gray-500">
        Space: play or pause · ← →: 1 second · Shift + ← →: 5 seconds
      </p>
    </div>
  );
};

interface DirectClipProps {
  url: string;
  startSec: number;
}

const DirectClip: React.FC<DirectClipProps & { onRetry: () => void }> = ({
  url,
  startSec,
  onRetry,
}) => {
  const playback = useClipPlayback(startSec);
  const [hasFailed, setHasFailed] = useState(false);
  return (
    <ClipVideo
      playback={playback}
      src={url}
      onLoaded={playback.startOnce}
      onError={() => setHasFailed(true)}
    >
      {hasFailed && (
        <ClipNotice
          actions={
            <>
              <ClipButton onClick={onRetry}>Retry</ClipButton>
              <ClipLink href={url}>Open Video URL</ClipLink>
            </>
          }
        >
          <p>
            The video cannot be played here. Check the connection, or open its
            address to see whether it is still available.
          </p>
        </ClipNotice>
      )}
    </ClipVideo>
  );
};

/** Plays a clip of a video file, e.g. an `.mp4` of a CDN. */
export const DirectClipPlayer: React.FC<DirectClipProps> = (props) => {
  const [attempt, setAttempt] = useState(1);
  return (
    <DirectClip
      key={attempt}
      {...props}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  );
};
