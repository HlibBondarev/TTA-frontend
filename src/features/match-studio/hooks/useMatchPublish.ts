import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../../../api/client";
import {
  studioBackendService,
  type PublishMatchStudioRequest,
  type PublishMatchStudioResponse,
} from "../../../services/studioBackendService";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  validatePublishReadiness,
  type PublishReadiness,
} from "../utils/publishReadinessUtils";
import type { FinalReview } from "./useFinalReview";
import type { UseStudioDraftResult } from "./useStudioDraft";
import type { UseStudioProjectResult } from "./useStudioProject";

const CLOCK_INTERVAL_MS = 60_000;
const PUBLISH_ERROR = "The match could not be published.";
/** Without an answer nobody knows whether the backend has finished. */
const UNKNOWN_RESULT_HINT =
  "TTA may have stored the match all the same. Publishing it again is safe, because it replaces the same data.";
const MAX_LISTED_ERRORS = 5;
const UNAUTHORIZED_STATUS = 401;
const REQUEST_TIMEOUT_STATUS = 408;
const FIRST_SERVER_ERROR_STATUS = 500;

/** Current time in milliseconds since the epoch, exact to a minute. */
function useClock(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

/** Tells whether the reviewed draft is the latest one of the engine. */
export type DraftStatus = Pick<
  UseStudioDraftResult,
  "isLoading" | "errorMessage"
>;

/** Checks the reviewed match after every change, and again later, because of its times. */
export function usePublishReadiness(
  { draft, matchFields, timeline }: FinalReview,
  project: StudioProject,
  { isDirty, pendingAction }: Pick<UseStudioProjectResult, "isDirty" | "pendingAction">,
  { isLoading, errorMessage }: DraftStatus,
): PublishReadiness {
  const nowMs = useClock();
  const isActionPending = pendingAction !== null;
  const substitutionWarningCount = timeline.warnings.length;
  return useMemo(
    () =>
      validatePublishReadiness(
        { project, draft },
        {
          matchFields,
          nowMs,
          isActionPending,
          isDraftLoading: isLoading,
          draftError: errorMessage,
          isProjectDirty: isDirty,
          substitutionWarningCount,
        },
      ),
    [
      project,
      draft,
      matchFields,
      nowMs,
      isActionPending,
      isLoading,
      errorMessage,
      isDirty,
      substitutionWarningCount,
    ],
  );
}

export interface MatchPublish {
  isPublishing: boolean;
  /** Why the last attempt failed; empty if the sign-in has expired. */
  errorMessages: string[];
  /** Whether TTA has refused the last attempt because nobody is signed in any more. */
  isSessionExpired: boolean;
  publish: () => Promise<void>;
}

/** Lists the fields that the .NET backend has refused, beside its general message. */
const describeFieldErrors = ({ problemDetails }: ApiError): string[] => {
  const messages = [
    ...new Set(Object.values(problemDetails?.errors ?? {}).flat()),
  ];
  const hiddenCount = messages.length - MAX_LISTED_ERRORS;
  return [
    ...messages.slice(0, MAX_LISTED_ERRORS),
    ...(hiddenCount > 0 ? [`And ${hiddenCount} more.`] : []),
  ];
};

/** A refusal is certain. A server or gateway that gives up may still have stored the match. */
const isResultUnknown = (err: unknown): boolean =>
  !(err instanceof ApiError) ||
  err.status === REQUEST_TIMEOUT_STATUS ||
  err.status >= FIRST_SERVER_ERROR_STATUS;

const isUnauthorized = (err: unknown): boolean =>
  err instanceof ApiError && err.status === UNAUTHORIZED_STATUS;

const describeError = (err: unknown): string[] => {
  const messages =
    err instanceof ApiError
      ? [err.message, ...describeFieldErrors(err)]
      : [getErrorMessage(err, PUBLISH_ERROR)];
  return isResultUnknown(err) ? [...messages, UNKNOWN_RESULT_HINT] : messages;
};

/**
 * Sends a reviewed match to TTA, never twice at the same time.
 *
 * @param onPublished - Called with the answer after the data of the teams was replaced.
 */
export function useMatchPublish(
  matchId: string,
  request: PublishMatchStudioRequest,
  onPublished: (response: PublishMatchStudioResponse) => void,
): MatchPublish {
  // A second click may come before the button is disabled.
  const isRunningRef = useRef(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [errorMessages, setErrorMessages] = useState<string[]>([]);
  const [isSessionExpired, setIsSessionExpired] = useState(false);

  const publish = async () => {
    if (isRunningRef.current) return;
    isRunningRef.current = true;
    setIsPublishing(true);
    setErrorMessages([]);
    setIsSessionExpired(false);
    try {
      onPublished(await studioBackendService.publishMatchStudio(matchId, request));
    } catch (err) {
      if (isUnauthorized(err)) {
        setIsSessionExpired(true);
      } else {
        setErrorMessages(describeError(err));
      }
    } finally {
      isRunningRef.current = false;
      setIsPublishing(false);
    }
  };

  return { isPublishing, errorMessages, isSessionExpired, publish };
}
