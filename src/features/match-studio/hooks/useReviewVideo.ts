import { useEffect, useRef, useState, type RefObject } from "react";
import type { StudioEngineClient } from "../services/studioEngineClient";
import {
  useStudioMediaToken,
  type UseStudioMediaTokenResult,
} from "./useStudioMediaToken";

/** A video that fails again this soon does not suffer from an expired address. */
export const RECOVERY_INTERVAL_MS = 30_000;
const VIDEO_ERROR =
  "The review video cannot be played. Check that the local engine is running.";

export interface UseReviewVideoResult {
  /** Token of the video, which also gives access to its native crops and cap crops. */
  access: UseStudioMediaTokenResult;
  /** Why the video cannot be shown. */
  errorMessage: string | null;
  handleError: () => void;
  handleLoaded: () => void;
  retry: () => void;
}

/** `recovering`: the video has failed and waits for a new address. */
type VideoState = "playable" | "recovering" | "failed";

/** A token that cannot be renewed does not matter while the video is still playable. */
const getErrorMessage = (
  state: VideoState,
  tokenError: string | null,
): string | null => {
  if (state === "playable") return null;
  return tokenError ?? (state === "failed" ? VIDEO_ERROR : null);
};

/**
 * Loads a video from a new address and goes on where it was.
 *
 * The position is set before the video is known, so the browser starts there. The playback speed
 * survives as well, because the player also keeps it as the default speed.
 */
const replaceSource = (video: HTMLVideoElement, url: string): void => {
  const { currentTime, paused } = video;
  video.src = url;
  if (currentTime > 0) video.currentTime = currentTime;
  // A failure to play is reported by the `error` event.
  if (!paused) video.play().catch(() => undefined);
};

/**
 * Keeps the review video of a project playable: its address holds a token that expires. A new token
 * replaces the address without losing the position, and a failed video gets one automatic retry.
 */
export function useReviewVideo(
  client: StudioEngineClient,
  projectId: string,
  videoRef: RefObject<HTMLVideoElement | null>,
): UseReviewVideoResult {
  const access = useStudioMediaToken(client, projectId);
  const { mediaToken, errorMessage: tokenError, refresh } = access;
  // Without its first address the video waits as well.
  const [state, setState] = useState<VideoState>("recovering");
  const lastRecoveryRef = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mediaToken) return;
    replaceSource(video, client.getReviewVideoUrl(projectId, mediaToken.token));
  }, [client, projectId, mediaToken, videoRef]);

  const recover = () => {
    lastRecoveryRef.current = Date.now();
    setState("recovering");
    refresh();
  };

  return {
    access,
    errorMessage: getErrorMessage(state, tokenError),
    handleError: () => {
      if (Date.now() - lastRecoveryRef.current < RECOVERY_INTERVAL_MS) {
        setState("failed");
      } else {
        recover();
      }
    },
    handleLoaded: () => setState("playable"),
    retry: recover,
  };
}
