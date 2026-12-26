import { useState } from "react";
import type { StudioMediaToken } from "../types/studioEngineTypes";
import type { UseStudioMediaTokenResult } from "./useStudioMediaToken";

export interface MediaRecovery {
  /** Token for the next attempt; `null` while there is nothing to try. */
  token: string | null;
  /** Whether a new token did not help either, or there is none to be had. */
  hasFailed: boolean;
  /** Reports that the current token was refused; the first time, a new one is requested. */
  reportRefusal: () => void;
  /** Starts anew, for another file or because the user asks for it; asks for a missing token. */
  restart: () => void;
}

/**
 * Gives a media file one more attempt with a new token, as the old one may have expired. Any
 * further failure has another reason.
 */
export function useMediaRecovery({
  mediaToken,
  isRefreshing,
  refresh,
}: UseStudioMediaTokenResult): MediaRecovery {
  const [refusedToken, setRefusedToken] = useState<StudioMediaToken | null>(
    null,
  );
  const [isRefusedAgain, setIsRefusedAgain] = useState(false);
  // Both are `null` until the very first token arrives.
  const isWaiting = refusedToken === mediaToken;
  const hasFailed = isRefusedAgain || (isWaiting && !isRefreshing);

  return {
    token: isWaiting || hasFailed ? null : (mediaToken?.token ?? null),
    hasFailed,
    reportRefusal: () => {
      if (refusedToken) {
        setIsRefusedAgain(true);
        return;
      }
      setRefusedToken(mediaToken);
      refresh();
    },
    restart: () => {
      setRefusedToken(null);
      setIsRefusedAgain(false);
      if (!mediaToken) refresh();
    },
  };
}
