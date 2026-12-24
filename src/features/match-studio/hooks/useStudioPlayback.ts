import { useRef, useState, type RefObject, type SyntheticEvent } from "react";
import {
  findDeadInterval,
  getSkipTargetSec,
  keepWatchedInterval,
  type DeadInterval,
} from "../utils/deadTimeSkipUtils";
import { roundToMs } from "../utils/videoTimeUtils";

export const PLAYBACK_RATES: readonly number[] = [1, 1.5, 2, 3];

type VideoEventHandler = (event: SyntheticEvent<HTMLVideoElement>) => void;

export interface StudioPlayback {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Position that is shown; it follows the video some times per second. */
  currentSec: number;
  isPlaying: boolean;
  rate: number;
  isSkipEnabled: boolean;
  /** Exact position at this moment, for a change that is made while the video plays. */
  readTimeSec: () => number;
  seek: (timeSec: number) => void;
  /** Moves the position forward, or back by a negative number of seconds. */
  step: (deltaSec: number) => void;
  togglePlay: () => void;
  setRate: (rate: number) => void;
  toggleSkip: () => void;
  videoHandlers: {
    onTimeUpdate: VideoEventHandler;
    onSeeking: VideoEventHandler;
    onPlay: VideoEventHandler;
    onPause: VideoEventHandler;
    onRateChange: VideoEventHandler;
  };
}

/**
 * Controls the review video and skips its dead time.
 *
 * A dead interval is only skipped when the playback runs into it. Whoever jumps into one wants to
 * see it, so it is played until its end.
 */
export function useStudioPlayback(
  deadIntervals: readonly DeadInterval[],
): StudioPlayback {
  const videoRef = useRef<HTMLVideoElement>(null);
  const watchedRef = useRef<DeadInterval | null>(null);
  const [currentSec, setCurrentSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentRate, setCurrentRate] = useState(1);
  const [isSkipEnabled, setIsSkipEnabled] = useState(true);

  const showPosition = (timeSec: number) => {
    watchedRef.current = findDeadInterval(deadIntervals, timeSec);
    setCurrentSec(timeSec);
  };

  const seek = (timeSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const lastSec = Number.isNaN(video.duration)
      ? Number.POSITIVE_INFINITY
      : video.duration;
    const targetSec = Math.min(Math.max(timeSec, 0), lastSec);
    video.currentTime = targetSec;
    showPosition(targetSec);
  };

  const handleTimeUpdate: VideoEventHandler = ({ currentTarget: video }) => {
    const timeSec = video.currentTime;
    setCurrentSec(timeSec);
    watchedRef.current = keepWatchedInterval(watchedRef.current, timeSec);
    if (!isSkipEnabled || video.paused || video.seeking) return;
    const targetSec = getSkipTargetSec(
      deadIntervals,
      timeSec,
      watchedRef.current,
    );
    if (targetSec !== null) video.currentTime = targetSec;
  };

  const showPlayState: VideoEventHandler = ({ currentTarget: video }) => {
    setIsPlaying(!video.paused);
    setCurrentSec(video.currentTime);
  };

  return {
    videoRef,
    currentSec,
    isPlaying,
    rate: currentRate,
    isSkipEnabled,
    readTimeSec: () => roundToMs(videoRef.current?.currentTime ?? 0),
    seek,
    step: (deltaSec) => seek((videoRef.current?.currentTime ?? 0) + deltaSec),
    togglePlay: () => {
      const video = videoRef.current;
      if (video?.paused) {
        // A failure to play is reported by the `error` event.
        video.play().catch(() => undefined);
      } else {
        video?.pause();
      }
    },
    setRate: (nextRate) => {
      const video = videoRef.current;
      if (!video) return;
      video.defaultPlaybackRate = nextRate;
      video.playbackRate = nextRate;
    },
    toggleSkip: () => {
      // Whoever switches it on during dead time wants to leave it.
      watchedRef.current = null;
      setIsSkipEnabled((current) => !current);
    },
    videoHandlers: {
      onTimeUpdate: handleTimeUpdate,
      onSeeking: ({ currentTarget }) => showPosition(currentTarget.currentTime),
      onPlay: showPlayState,
      onPause: showPlayState,
      onRateChange: ({ currentTarget }) =>
        setCurrentRate(currentTarget.playbackRate),
    },
  };
}
