import { useRef } from "react";
import {
  useStudioPlayback,
  type StudioPlayback,
} from "../../match-studio/hooks/useStudioPlayback";
import type { DeadInterval } from "../../match-studio/utils/deadTimeSkipUtils";

/** A clip is watched as it is, so nothing in it is skipped. */
const NO_DEAD_TIME: readonly DeadInterval[] = [];

export interface ClipPlayback extends StudioPlayback {
  /**
   * Plays the clip from its start, but only the first time. A video that is loaded again, e.g. with
   * a new media token, goes on where it was.
   */
  startOnce: () => void;
  /** Goes back to the start of the clip and plays it again. */
  restart: () => void;
}

/** Controls an HTML5 video that shows the clip of an event. */
export function useClipPlayback(startSec: number): ClipPlayback {
  const playback = useStudioPlayback(NO_DEAD_TIME);
  const { videoRef, seek } = playback;
  const hasStartedRef = useRef(false);

  const restart = () => {
    seek(startSec);
    // A browser that refuses to play by itself leaves the video paused at the start of the clip.
    videoRef.current?.play().catch(() => undefined);
  };

  return {
    ...playback,
    restart,
    startOnce: () => {
      if (hasStartedRef.current) return;
      hasStartedRef.current = true;
      restart();
    },
  };
}
