import { useCallback, useEffect, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioMediaToken } from "../types/studioEngineTypes";

const MINUTE_MS = 60_000;
/** A token is replaced this long before it expires, or earlier if it is short-lived. */
const REFRESH_MARGIN_MS = 5 * MINUTE_MS;
const REFRESH_MARGIN_SHARE = 0.2;
export const MIN_REFRESH_DELAY_MS = 0.5 * MINUTE_MS;
/** A timer cannot wait much longer than some weeks and would fire at once instead. */
export const MAX_REFRESH_DELAY_MS = 24 * 60 * MINUTE_MS;
/** Used when a new token looks expired, because the clocks of browser and engine differ. */
export const UNKNOWN_EXPIRY_DELAY_MS = 5 * MINUTE_MS;
export const RETRY_DELAY_MS = MINUTE_MS;
const TOKEN_ERROR = "The local engine gave no access to the review video.";

export interface UseStudioMediaTokenResult {
  /** A new object for every token, even if two of them are equal. */
  mediaToken: StudioMediaToken | null;
  /** Why the last request failed; the previous token stays available. */
  errorMessage: string | null;
  /** Whether a request for a new token is running. */
  isRefreshing: boolean;
  /** Asks for a new token now, unless a request is running already. */
  refresh: () => void;
}

interface TokenState {
  /** Number of the last request that was started. */
  request: number;
  /** Number of the last request that has ended. */
  settledRequest: number;
  mediaToken: StudioMediaToken | null;
  errorMessage: string | null;
  /** Time from the end of a request to the start of the next one. */
  delayMs: number;
}

const INITIAL_STATE: TokenState = {
  request: 1,
  settledRequest: 0,
  mediaToken: null,
  errorMessage: null,
  delayMs: 0,
};

/** Returns when to replace a new token; never so soon that requests could follow each other. */
export const getRefreshDelayMs = (expiresAt: string, nowMs: number): number => {
  const remainingMs = Date.parse(expiresAt) - nowMs;
  if (Number.isNaN(remainingMs) || remainingMs <= 0) {
    return UNKNOWN_EXPIRY_DELAY_MS;
  }
  const marginMs = Math.min(
    REFRESH_MARGIN_MS,
    remainingMs * REFRESH_MARGIN_SHARE,
  );
  return Math.min(
    Math.max(remainingMs - marginMs, MIN_REFRESH_DELAY_MS),
    MAX_REFRESH_DELAY_MS,
  );
};

const startRequest = (state: TokenState): TokenState =>
  state.settledRequest === state.request
    ? { ...state, request: state.request + 1 }
    : state;

/**
 * Provides the token for the addresses of the review video and its crops, which is valid for one
 * project only, and replaces it before it expires. A failed request is repeated later; minting a
 * token is free.
 *
 * Mount the component anew (`key`) for another project.
 */
export function useStudioMediaToken(
  client: StudioEngineClient,
  projectId: string,
): UseStudioMediaTokenResult {
  const [state, setState] = useState(INITIAL_STATE);
  const { request, settledRequest, mediaToken, errorMessage, delayMs } = state;

  const refresh = useCallback(() => setState(startRequest), []);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (changes: Partial<TokenState>) => {
      if (controller.signal.aborted) return;
      setState((current) => ({
        ...current,
        ...changes,
        settledRequest: request,
      }));
    };
    client.createMediaToken(projectId, { signal: controller.signal }).then(
      (newToken) =>
        settle({
          mediaToken: { ...newToken },
          errorMessage: null,
          delayMs: getRefreshDelayMs(newToken.expiresAt, Date.now()),
        }),
      (err: unknown) =>
        settle({
          errorMessage: getErrorMessage(err, TOKEN_ERROR),
          delayMs: RETRY_DELAY_MS,
        }),
    );
    return () => controller.abort();
  }, [client, projectId, request]);

  useEffect(() => {
    if (settledRequest !== request) return;
    const timer = setTimeout(refresh, delayMs);
    return () => clearTimeout(timer);
  }, [settledRequest, request, delayMs, refresh]);

  return {
    mediaToken,
    errorMessage,
    isRefreshing: settledRequest !== request,
    refresh,
  };
}
