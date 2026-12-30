import { useState } from "react";
import type { StudioEngineClient } from "../services/studioEngineClient";
import { useNativeLoupe, type NativeLoupe } from "./useNativeLoupe";
import type { UseStudioMediaTokenResult } from "./useStudioMediaToken";
import type { StudioPlayback } from "./useStudioPlayback";

export interface LoupeSelection {
  loupe: NativeLoupe;
  /** Whether a click or a drag on the video selects a region for the Loupe. */
  isSelecting: boolean;
  toggleSelecting: () => void;
  stopSelecting: () => void;
}

/** Loupe whose region is selected on the paused video. */
export function useLoupeSelection(
  client: StudioEngineClient,
  projectId: string,
  access: UseStudioMediaTokenResult,
  playback: Pick<StudioPlayback, "isPlaying" | "videoRef" | "readTimeSec">,
): LoupeSelection {
  const loupe = useNativeLoupe(client, projectId, access, playback);
  const [isSelecting, setIsSelecting] = useState(false);
  return {
    loupe,
    isSelecting: isSelecting && loupe.isAvailable,
    toggleSelecting: () => setIsSelecting((current) => !current),
    stopSelecting: () => setIsSelecting(false),
  };
}
