import { useEffect, useEffectEvent, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import {
  StudioEngineError,
  type StudioEngineErrorKind,
} from "../services/studioEngineError";
import type {
  NormalizedBox,
  StudioNativeCropResult,
} from "../types/studioEngineTypes";
import { useMediaRecovery } from "./useMediaRecovery";
import type { UseStudioMediaTokenResult } from "./useStudioMediaToken";
import type { StudioPlayback } from "./useStudioPlayback";

/** The largest image of the engine keeps the native pixels of every region of a usual size. */
const MAX_OUTPUT_SIZE = 2048;
const LOUPE_ERROR = "The original video could not be read.";
/** The general messages of the engine name the API key and Gemini, which a crop does not need. */
const ERROR_BY_KIND: Readonly<Partial<Record<StudioEngineErrorKind, string>>> = {
  auth: "The local engine gave no access to the original video.",
  unavailable: "The local engine is busy with other crops. Try again in a moment.",
};

/** Region of one frame. */
export interface LoupeRegion {
  box: NormalizedBox;
  videoTimeSec: number;
}

export interface LoupeImage extends Omit<StudioNativeCropResult, "blob"> {
  /** Object URL; it is released as soon as the image is not shown any more. */
  url: string;
}

export type LoupeStatus = "idle" | "loading" | "ready" | "failed";

export interface NativeLoupe {
  /** Crops are only cut while the video is paused. */
  isAvailable: boolean;
  status: LoupeStatus;
  /** Region that is loading or shown, or that has failed. */
  region: LoupeRegion | null;
  image: LoupeImage | null;
  errorMessage: string | null;
  /** Cuts out a region of the frame that the video shows, or of another one. */
  capture: (box: NormalizedBox, videoTimeSec?: number) => void;
  /** Repeats a request that has failed. */
  retry: () => void;
  /** Removes the image, and stops a running request. */
  clear: () => void;
}

interface LoupeOutcome {
  region: LoupeRegion;
  image: LoupeImage | null;
  errorMessage: string | null;
}

const isAccessError = (err: unknown): boolean =>
  err instanceof StudioEngineError && err.kind === "auth";

const describeError = (err: unknown): string => {
  const message =
    err instanceof StudioEngineError ? ERROR_BY_KIND[err.kind] : undefined;
  return message ?? getErrorMessage(err, LOUPE_ERROR);
};

const getStatus = (
  region: LoupeRegion | null,
  outcome: LoupeOutcome | null,
): LoupeStatus => {
  if (!region) return "idle";
  if (!outcome) return "loading";
  return outcome.image ? "ready" : "failed";
};

/**
 * Shows regions of the original clips in their native resolution.
 *
 * Decoding a frame of a 4K or 6.2K clip keeps the computer busy for a second or two, so it never
 * happens during the playback: requests need a paused video, and starting it stops a running one.
 * A newer request and unmounting stop it as well.
 *
 * @param access - Token of the review video; an expired one is replaced once per request.
 */
export function useNativeLoupe(
  client: StudioEngineClient,
  projectId: string,
  access: UseStudioMediaTokenResult,
  {
    isPlaying,
    videoRef,
    readTimeSec,
  }: Pick<StudioPlayback, "isPlaying" | "videoRef" | "readTimeSec">,
): NativeLoupe {
  const recovery = useMediaRecovery(access);
  const [region, setRegion] = useState<LoupeRegion | null>(null);
  const [lastOutcome, setLastOutcome] = useState<LoupeOutcome | null>(null);
  const settled = (lastOutcome?.region ?? null) === region ? lastOutcome : null;
  const isPending = region !== null && settled === null;

  if (isPending && isPlaying) {
    setRegion(null);
  } else if (isPending && recovery.hasFailed) {
    const errorMessage = access.errorMessage ?? ERROR_BY_KIND.auth ?? null;
    setLastOutcome({ region, image: null, errorMessage });
  }

  const showCrop = useEffectEvent(
    (target: LoupeRegion, { blob, ...details }: StudioNativeCropResult) =>
      setLastOutcome({
        region: target,
        image: { ...details, url: URL.createObjectURL(blob) },
        errorMessage: null,
      }),
  );
  const handleError = useEffectEvent((target: LoupeRegion, err: unknown) => {
    if (isAccessError(err)) {
      recovery.reportRefusal();
    } else {
      setLastOutcome({
        region: target,
        image: null,
        errorMessage: describeError(err),
      });
    }
  });

  const token = isPending ? recovery.token : null;
  useEffect(() => {
    if (!region || !token) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = {
      ...region.box,
      videoTimeSec: region.videoTimeSec,
      maxOutputSize: MAX_OUTPUT_SIZE,
    };
    client.fetchNativeCrop(projectId, token, request, { signal }).then(
      (crop) => {
        if (!signal.aborted) showCrop(region, crop);
      },
      (err: unknown) => {
        if (!signal.aborted) handleError(region, err);
      },
    );
    return () => controller.abort();
  }, [client, projectId, region, token]);

  const imageUrl = lastOutcome?.image?.url;
  useEffect(() => {
    if (!imageUrl) return;
    return () => URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  const show = (next: LoupeRegion | null) => {
    setLastOutcome(null);
    setRegion(next);
  };
  const load = (next: LoupeRegion) => {
    recovery.restart();
    show(next);
  };
  /** The state of the playback follows the video with a delay, so the video itself decides. */
  const isPaused = () => !isPlaying && videoRef.current?.paused !== false;

  return {
    isAvailable: !isPlaying,
    status: getStatus(region, settled),
    region,
    image: settled?.image ?? null,
    errorMessage: settled?.errorMessage ?? null,
    capture: (box, videoTimeSec = readTimeSec()) => {
      if (isPaused()) load({ box, videoTimeSec });
    },
    retry: () => {
      if (region && isPaused()) load({ ...region });
    },
    clear: () => show(null),
  };
}
