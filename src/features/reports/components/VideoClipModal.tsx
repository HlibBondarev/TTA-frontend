import React, { useEffect, useId, useRef, useState } from "react";
import { ModalDialog } from "../../matches/components/ModalDialog";
import {
  buildYouTubeEmbedUrl,
  buildYouTubeWatchUrl,
  getClipStartSec,
  type ReviewVideoSource,
} from "../utils/videoClipUrlUtils";
import { describeClipStart, type VideoClip } from "../utils/videoClipUtils";
import { ClipButton, ClipLink } from "./ClipControls";
import { DirectClipPlayer } from "./ClipVideo";
import { StudioClipPlayer } from "./StudioClipPlayer";

const YouTubeClipPlayer: React.FC<{ videoId: string; startSec: number }> = ({
  videoId,
  startSec,
}) => {
  // The player of YouTube cannot be controlled from here, so a new one starts at the beginning.
  const [playCount, setPlayCount] = useState(1);
  return (
    <div className="space-y-3">
      <iframe
        key={playCount}
        src={buildYouTubeEmbedUrl(videoId, startSec)}
        title="YouTube video clip"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        className="aspect-video w-full rounded-xl border-0 bg-black"
      />
      <div className="flex flex-wrap gap-2">
        <ClipButton onClick={() => setPlayCount((current) => current + 1)}>
          Restart (-2s)
        </ClipButton>
        <ClipLink href={buildYouTubeWatchUrl(videoId, startSec)}>
          Open on YouTube
        </ClipLink>
      </div>
    </div>
  );
};

const ClipPlayer: React.FC<{ source: ReviewVideoSource; startSec: number }> = ({
  source,
  startSec,
}) => {
  switch (source.kind) {
    case "youtube":
      return <YouTubeClipPlayer videoId={source.videoId} startSec={startSec} />;
    case "studio_engine":
      return <StudioClipPlayer source={source} startSec={startSec} />;
    case "direct":
      return <DirectClipPlayer url={source.url} startSec={startSec} />;
  }
};

const ClipSummary: React.FC<{ clip: VideoClip }> = ({ clip }) => {
  const { eventName, isPositive, playerLabel, periodNumber, matchTime } = clip;
  const moment = [
    periodNumber === null ? null : `Period ${periodNumber}`,
    matchTime,
  ].filter((part) => part !== null);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-300">
      <span className="flex items-center gap-1.5 font-bold text-white">
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${isPositive ? "bg-emerald-400" : "bg-rose-500"}`}
        />
        <span className="sr-only">
          {isPositive ? "Positive event:" : "Negative event:"}
        </span>
        <span>{eventName}</span>
      </span>
      {playerLabel && <span>{playerLabel}</span>}
      {moment.length > 0 && (
        <span className="font-mono text-gray-400">{moment.join(" · ")}</span>
      )}
      <span className="text-indigo-300">
        {describeClipStart(clip.videoTimeSec)}
      </span>
    </div>
  );
};

export interface VideoClipModalProps {
  clip: VideoClip;
  source: ReviewVideoSource;
  onClose: () => void;
}

/** Shows the review video from two seconds before an event. Mount it only while it is open. */
export const VideoClipModal: React.FC<VideoClipModalProps> = ({
  clip,
  source,
  onClose,
}) => {
  const titleId = useId();
  const playerRef = useRef<HTMLElement>(null);

  // `ModalDialog` has remembered the play trigger by now and has focused its close button, where
  // the space bar would close the clip instead of playing it.
  useEffect(() => {
    playerRef.current?.focus();
  }, []);

  return (
    <ModalDialog
      isOpen
      onClose={onClose}
      titleId={titleId}
      title="Video Clip"
      titleClassName="text-emerald-400"
      maxWidthClass="max-w-3xl"
    >
      <ClipSummary clip={clip} />
      <section
        ref={playerRef}
        tabIndex={-1}
        aria-label="Video player"
        className="min-h-0 overflow-y-auto outline-none"
      >
        <ClipPlayer
          source={source}
          startSec={getClipStartSec(clip.videoTimeSec)}
        />
      </section>
    </ModalDialog>
  );
};
